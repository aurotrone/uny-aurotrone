import { isPromiseLike } from "@aurotrone/normalization-core/promise-like";
import { SqliteCoordinatorError } from "../infra/sqlite-lifecycle-errors.js";
import { runSqliteReadOperationSync } from "../infra/sqlite-schema-facts.js";
import { assertExistingDatabaseIdentity } from "../infra/sqlite-worker-identity.js";
import {
  getAurotroneDatabaseMaintenanceScope,
  observeAurotroneDatabaseMaintenanceResource,
  type AurotroneDatabaseMaintenanceScope,
} from "./aurotrone-state-db-async-lifecycle.js";
import {
  captureAurotroneStateDatabaseReadAdmission,
  openAuroStateDatabaseCache,
  registerAurotroneStatePathAsyncResource,
  requireAurotroneStateDatabaseIdentity,
} from "./aurotrone-state-db-cache.js";
import type { AurotroneStateDatabase } from "./aurotrone-state-db-contract.js";
import {
  assertStateReadSchema,
  openAurotroneStateReadOnlyLocation,
} from "./aurotrone-state-db-read-connection.js";
import { isManagedStateTransaction } from "./aurotrone-state-db-transaction.js";
import { allowsMaintenanceLiveAuthorityReads } from "./aurotrone-state-maintenance-context.js";
import type { AurotroneStateReadOnlyDatabase } from "./aurotrone-state-read.types.js";

export type ReusedAurotroneStateReadOnlyDatabase<T> = { reused: false } | { reused: true; value: T };

const maintenanceReaders = new WeakMap<
  AurotroneDatabaseMaintenanceScope,
  Map<string, { read: <T>(operation: (db: AurotroneStateReadOnlyDatabase) => T) => T }>
>();

export function withMaintenanceAurotroneStateDatabaseReadOnly<T>(
  operation: (database: AurotroneStateReadOnlyDatabase) => T,
  pathname: string,
): ReusedAurotroneStateReadOnlyDatabase<T> {
  const scope = getAurotroneDatabaseMaintenanceScope();
  if (!scope || !allowsMaintenanceLiveAuthorityReads(scope, pathname)) {
    return { reused: false };
  }
  scope.assertReadAdmission();
  let readers = maintenanceReaders.get(scope);
  if (!readers) {
    readers = new Map();
    maintenanceReaders.set(scope, readers);
  }
  let reader = readers.get(pathname);
  if (!reader) {
    const admission = captureAurotroneStateDatabaseReadAdmission(pathname);
    assertExistingDatabaseIdentity(pathname, admission.identity.key, admission.identity.birthtime);
    const connection = openAurotroneStateReadOnlyLocation(pathname, pathname);
    let closed = false;
    const close = () => {
      if (closed) {
        return;
      }
      if (!connection.close()) {
        throw new Error("Maintenance authority reader cleanup is incomplete");
      }
      closed = true;
      readers.delete(pathname);
      unregister();
    };
    const unregister = registerAurotroneStatePathAsyncResource(admission, async () => {
      close();
    });
    scope.own(connection, "shared-handles", close);
    reader = {
      read(readOperation) {
        admission.assertCurrent();
        assertExistingDatabaseIdentity(
          pathname,
          admission.identity.key,
          admission.identity.birthtime,
        );
        const value = runSqliteReadOperationSync(connection.database.db, () => {
          assertStateReadSchema(connection.database.db, pathname);
          return readOperation(connection.database);
        });
        if (isPromiseLike(value)) {
          throw new SqliteCoordinatorError(
            "SQLite maintenance authority read must remain synchronous",
          );
        }
        return value;
      },
    };
    readers.set(pathname, reader);
  }
  return { reused: true, value: reader.read(operation) };
}

export function withCachedAurotroneStateDatabaseReadOnly<T>(
  operation: (database: AurotroneStateReadOnlyDatabase) => T,
  pathname: string,
  currentAuthority: boolean,
): ReusedAurotroneStateReadOnlyDatabase<T> {
  return (
    openAuroStateDatabaseCache.withCachedAurotroneStateDatabase(
      pathname,
      { readOnly: true },
      (opened): ReusedAurotroneStateReadOnlyDatabase<T> => {
        if (!opened.db.isOpen) {
          return { reused: false };
        }
        const ownedTransaction = currentAuthority && isManagedStateTransaction(opened.db);
        if (opened.db.isTransaction && !ownedTransaction) {
          return { reused: false };
        }
        try {
          assertStateReadSchema(opened.db, pathname);
          observeAurotroneDatabaseMaintenanceResource(opened.db);
          const value = operation(opened);
          if (ownedTransaction && isPromiseLike(value)) {
            throw new SqliteCoordinatorError(
              "SQLite current-authority read must remain synchronous",
            );
          }
          return { reused: true, value };
        } catch (error) {
          openAuroStateDatabaseCache.evictAurotroneStateDatabaseAfterCorruption(opened, error);
          throw error;
        }
      },
    ) ?? { reused: false }
  );
}

export function canReadWarmNativeSourceIndependently(
  database: AurotroneStateDatabase,
  pathname: string,
  admittedIdentity: string,
): boolean {
  const identity = requireAurotroneStateDatabaseIdentity(database);
  if (identity.key !== admittedIdentity) {
    return false;
  }
  try {
    assertExistingDatabaseIdentity(pathname, identity.key);
    return true;
  } catch {
    return false;
  }
}
