import { isPromiseLike } from "@aurotrone/normalization-core/promise-like";
import { requireNativeDatabaseFile } from "../infra/database-engine/physical-facts.js";
import { isPostgresSqlConnection } from "../infra/sql-connection.js";
import {
  SqliteCoordinatorError,
  throwSqliteLifecycleErrors,
} from "../infra/sqlite-lifecycle-errors.js";
import { runSqliteReadOperationSync } from "../infra/sqlite-schema-facts.js";
import { assertTransactionUsable, runSqliteReadSnapshotSync } from "../infra/sqlite-transaction.js";
import { assertExistingDatabaseIdentity } from "../infra/sqlite-worker-identity.js";
import { hasUpdateDoctorMigrationCapture } from "../infra/update-doctor-migration-context.js";
import {
  getAurotroneDatabaseMaintenanceResourceScope,
  getAurotroneDatabaseMaintenanceScope,
  isStateDatabaseReadAdmissionInvalidatedError,
} from "./aurotrone-state-db-async-lifecycle.js";
import {
  captureAurotroneStateDatabaseReadAdmission,
  openAuroStateDatabaseCache,
  registerAurotroneStateDatabaseAsyncResource,
  requireAurotroneStateDatabaseIdentity,
  retainAurotroneStateDatabaseForIndependentRead,
} from "./aurotrone-state-db-cache.js";
import type {
  AurotroneStateDatabaseOptions,
  AurotroneStateSchemaReadAdmission,
} from "./aurotrone-state-db-contract.js";
import { isStatePostgres } from "./aurotrone-state-db-engine.js";
import {
  assertStateReadSchema,
  openAurotroneStateReadConnection,
  type AurotroneStateReadConnection,
} from "./aurotrone-state-db-read-connection.js";
import { canReadWarmNativeSourceIndependently } from "./aurotrone-state-db-readonly-reuse.js";
import { withCurrentAurotroneStateReadScope } from "./aurotrone-state-db-readonly.js";
import { admitStateSchemaFacts } from "./aurotrone-state-db-schema-version.js";
import { allowsMaintenanceLiveAuthorityReads } from "./aurotrone-state-maintenance-context.js";
import type { AurotroneStateReadOnlyDatabase } from "./aurotrone-state-read.types.js";

type CurrentWarmReadResult<T> = { available: false } | { available: true; value: T };

export function createAurotroneStateCurrentWarmReader<T>(
  operation: (database: AurotroneStateReadOnlyDatabase) => T,
  options: AurotroneStateDatabaseOptions,
  openStateSchemaReadAdmission?: AurotroneStateSchemaReadAdmission,
): () => CurrentWarmReadResult<T> {
  let bound:
    | {
        path: string;
        scope: ReturnType<typeof getAurotroneDatabaseMaintenanceScope>;
        read(): CurrentWarmReadResult<T>;
      }
    | undefined;
  return () => {
    return withCurrentAurotroneStateReadScope(options, (pathname) => {
      const scope = getAurotroneDatabaseMaintenanceScope();
      if (!scope?.ownsSchemaMaintenance || (bound && bound.scope !== scope)) {
        return { available: false };
      }
      if (!isStatePostgres() && hasUpdateDoctorMigrationCapture()) {
        return { available: false };
      }
      if (isStatePostgres()) {
        requireNativeDatabaseFile("postgres", "repair");
      }
      if (bound && bound.path !== pathname) {
        throw new Error("Current shared-state reader cannot change its database before cleanup");
      }
      if (!bound) {
        const native = openAuroStateDatabaseCache.getCachedAurotroneStateDatabase(pathname, {
          readOnly: true,
        });
        const liveSource = allowsMaintenanceLiveAuthorityReads(scope, pathname);
        if (!native?.db.isOpen && !liveSource) {
          return { available: false };
        }
        const sourceScope = native && getAurotroneDatabaseMaintenanceResourceScope(native.db);
        if (sourceScope && sourceScope !== scope) {
          return { available: false };
        }
        const admission = captureAurotroneStateDatabaseReadAdmission(pathname);
        const identity = native ? requireAurotroneStateDatabaseIdentity(native) : admission.identity;
        if (
          !identity.key.startsWith("file:") ||
          (native && !canReadWarmNativeSourceIndependently(native, pathname, identity.key))
        ) {
          return { available: false };
        }
        const retained = native
          ? retainAurotroneStateDatabaseForIndependentRead(pathname, "cached-read")
          : undefined;
        if (native && !retained) {
          return { available: false };
        }
        let connection: ReturnType<typeof openAurotroneStateReadConnection>;
        try {
          connection = openAurotroneStateReadConnection(pathname, pathname, identity.key);
        } catch (error) {
          try {
            retained?.release();
          } catch (cleanupError) {
            throwSqliteLifecycleErrors(
              [error, cleanupError],
              "Current shared-state reader open and cleanup failed.",
            );
          }
          throw error;
        }
        let active = true;
        let unregister = () => {};
        const assertCurrent = () => {
          if (!active) {
            throw new Error("Current shared-state reader is closed");
          }
          scope?.assertReadAdmission();
          try {
            admission.assertCurrent();
          } catch (error) {
            if (!isStateDatabaseReadAdmissionInvalidatedError(error)) {
              throw error;
            }
            close();
            return false;
          }
          retained?.assertCurrent();
          assertExistingDatabaseIdentity(pathname, identity.key);
          openAuroStateDatabaseCache.assertAurotroneStateDatabaseFreshOpenAllowedAtPath(
            pathname,
            options.env ?? process.env,
          );
          return true;
        };
        const close = () => {
          if (!active) {
            return;
          }
          if (!connection.close()) {
            throw new Error("Current shared-state reader cleanup is incomplete");
          }
          retained?.release();
          active = false;
          if (bound === reader) {
            bound = undefined;
          }
          unregister();
        };
        const reader = {
          path: pathname,
          scope,
          read(): CurrentWarmReadResult<T> {
            if (!assertCurrent()) {
              return { available: false };
            }
            const result = runAurotroneStateCurrentReadConnection(
              connection,
              operation,
              openStateSchemaReadAdmission,
            );
            retained?.observe();
            return { available: true, value: result };
          },
        };
        const resource = {
          async close(closingIdentity?: { key: string; canonicalPath: string }) {
            if (
              !active ||
              (closingIdentity &&
                closingIdentity.key !== identity.key &&
                closingIdentity.canonicalPath !== identity.canonicalPath)
            ) {
              return;
            }
            close();
          },
        };
        unregister = registerAurotroneStateDatabaseAsyncResource(resource);
        scope?.own(resource, "shared-resources", () => resource.close());
        bound = reader;
      }
      return bound.read();
    });
  };
}

function runAurotroneStateCurrentReadConnection<T>(
  connection: AurotroneStateReadConnection,
  operation: (database: AurotroneStateReadOnlyDatabase) => T,
  openStateSchemaReadAdmission?: AurotroneStateSchemaReadAdmission,
): T {
  const { db, path: pathname } = connection.database;
  let closeAdmission: (() => void) | undefined;
  const errors: unknown[] = [];
  let result!: T;
  try {
    if (isPostgresSqlConnection(db)) {
      requireNativeDatabaseFile("postgres", "repair");
    }
    closeAdmission = openStateSchemaReadAdmission?.(db);
    const context = openStateSchemaReadAdmission ? "doctor-maintenance" : "runtime";
    runSqliteReadOperationSync(db, () => {
      admitStateSchemaFacts(db, pathname, context);
      assertStateReadSchema(db, pathname, undefined, context);
    });
    result = runSqliteReadSnapshotSync(db, () => {
      const value = operation(connection.database);
      if (isPromiseLike(value)) {
        throw new SqliteCoordinatorError("SQLite current-authority read must remain synchronous");
      }
      return value;
    });
  } catch (error) {
    errors.push(error);
  }
  try {
    closeAdmission?.();
  } catch (error) {
    errors.push(error);
  }
  try {
    assertTransactionUsable(db);
  } catch (error) {
    errors.push(error);
  }
  throwSqliteLifecycleErrors(errors, "Current shared-state read and schema cleanup failed.");
  return result;
}
