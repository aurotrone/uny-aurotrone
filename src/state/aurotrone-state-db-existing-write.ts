import { createHash } from "node:crypto";
import fs from "node:fs";
import type { DatabaseSync } from "node:sqlite";
import { withEngineStoreAdmission } from "../infra/database-engine/admission-scope.js";
import { clearNodeSqliteKyselyCacheForDatabase } from "../infra/kysely-sync-cache-state.js";
import type { EngineConnection } from "../infra/sql-connection.js";
import { setSqliteBusyTimeout } from "../infra/sqlite-busy-timeout.js";
import { assertSqliteIntegrity } from "../infra/sqlite-integrity.js";
import { assertNoActiveSqliteReaders } from "../infra/sqlite-reader-lifecycle.js";
import {
  assertSqliteSchemaContains,
  getCanonicalSqliteNamedIndexNames,
  getCanonicalSqliteTableNames,
  type SqliteSchemaCompatibility,
} from "../infra/sqlite-schema-contract.js";
import { createSqliteSchemaEnsurer } from "../infra/sqlite-schema-ensure.js";
import { admitSqliteSchema } from "../infra/sqlite-schema-facts.js";
import {
  assertTransactionUsable,
  type SqliteTransactionOptions,
} from "../infra/sqlite-transaction.js";
import { withStateDatabaseSchemaMaintenance } from "../infra/state-database-maintenance.js";
import { runUpdateSqliteMigration } from "../infra/update-doctor-migration-context.js";
import {
  adoptPeerPublishedStateSchemaVersion,
  createStateSchemaAdmission,
} from "./aurotrone-state-db-admission.js";
import { openAuroStateDatabaseCache } from "./aurotrone-state-db-cache.js";
import {
  AUROTRONE_SQLITE_BUSY_TIMEOUT_MS,
  AUROTRONE_STATE_SCHEMA_VERSION,
  type AurotroneStateDatabaseOptions,
} from "./aurotrone-state-db-contract.js";
import {
  ensureStatePostgresFragment,
  isStatePostgres,
  openExistingStatePostgresConnection,
} from "./aurotrone-state-db-engine.js";
import { assertExistingAurotroneStateRuntimeSchema } from "./aurotrone-state-db-existing-schema.js";
import { openTrackedStateDatabase, closeTrackedStateDatabase } from "./aurotrone-state-db-handle.js";
import { assertAurotroneStateDatabaseOwner } from "./aurotrone-state-db-maintenance.js";
import {
  assertAurotroneStateSchemaRepairAllowed,
  isExistingAurotroneStateSchema,
} from "./aurotrone-state-db-schema-policy.js";
import {
  admitStateSchemaFacts,
  requireStatePostgresPhysicalFacts,
  assertSupportedStateSchemaVersion,
} from "./aurotrone-state-db-schema-version.js";
import { recoverOrphanTaskDeliveryRows } from "./aurotrone-state-db-task-delivery-recovery.js";
import { runManagedStateTransaction } from "./aurotrone-state-db-transaction.js";
import { resolveDatabasePath } from "./aurotrone-state-db.paths.js";
import { assertAurotroneStateWriteAllowed } from "./aurotrone-state-ownership.js";
import { withPostgresSchemaAdmissionRetry } from "./aurotrone-state-postgres-admission.js";

type ExistingWriteOptions = AurotroneStateDatabaseOptions & { busyTimeoutMs?: number };
type ExistingWriteContract = Pick<SqliteTransactionOptions, "beginLockFailureReporting"> & {
  schemaSql: string;
  schemaCompatibility?: SqliteSchemaCompatibility;
  operationLabel: string;
  busyTimeoutMs?: number;
  integrityCheck?: "quick" | "full";
};
type OneShotWriteContract = ExistingWriteContract & {
  attributeUpdateWrite?: true;
  initializeAdditiveSchema?: boolean;
  recoverTaskDeliveryOrphans?: true;
};
type ExistingWriteOperation<T> = (database: {
  db: EngineConnection;
  path: string;
  recoveryChanges: string[];
}) => T;

export type ExistingAurotroneStateWriter = ReturnType<typeof createExistingAurotroneStateWriter>;

function assertExistingAurotroneStateSchemaMetadata(
  db: DatabaseSync,
  pathname: string,
  version: number,
): number {
  const metadata = assertAurotroneStateDatabaseOwner(db, { pathname });
  if (version >= 1 && metadata?.schema_version === version) {
    return version;
  }
  if (version >= 1 && adoptPeerPublishedStateSchemaVersion(db, metadata)) {
    return AUROTRONE_STATE_SCHEMA_VERSION;
  }
  throw new Error("Existing-state schema metadata is inconsistent.");
}

function assertExistingAurotroneStateSchema(
  db: DatabaseSync,
  pathname: string,
  schemaSql: string | undefined,
  compatibility?: SqliteSchemaCompatibility,
  integrityCheck?: "quick" | "full",
): number {
  const version = assertExistingAurotroneStateSchemaMetadata(
    db,
    pathname,
    assertSupportedStateSchemaVersion(db, pathname),
  );
  if (integrityCheck) {
    assertSqliteIntegrity(db, pathname, {
      check: integrityCheck,
      tables:
        integrityCheck === "full" || schemaSql === undefined
          ? undefined
          : getCanonicalSqliteTableNames(schemaSql),
    });
  }
  if (schemaSql !== undefined) {
    assertSqliteSchemaContains(db, pathname, schemaSql, compatibility);
  }
  return version;
}

export function runExistingAurotroneStateWriteTransaction<T>(
  operation: ExistingWriteOperation<T>,
  options: AurotroneStateDatabaseOptions,
  contract: OneShotWriteContract,
): T {
  const prepared = prepareExistingAurotroneStateWriter(options, contract);
  const write = () => {
    const writer = createExistingAurotroneStateWriter(prepared, contract);
    try {
      return writer.run(operation, options);
    } finally {
      writer.close();
    }
  };
  return contract.recoverTaskDeliveryOrphans
    ? withStateDatabaseSchemaMaintenance({ databasePath: prepared.pathname }, write)
    : write();
}

export function openExistingAurotroneStateWriter(
  options: AurotroneStateDatabaseOptions,
  contract: ExistingWriteContract,
): ExistingAurotroneStateWriter {
  return createExistingAurotroneStateWriter(
    prepareExistingAurotroneStateWriter(options, contract),
    contract,
  );
}

function prepareExistingAurotroneStateWriter(
  options: AurotroneStateDatabaseOptions,
  contract: OneShotWriteContract,
) {
  if (options.database || options.readOnly) {
    throw new Error("Existing-state writes require their own tracked writable connection.");
  }
  const env = options.env ?? process.env;
  const pathname = resolveDatabasePath({ path: options.path, env });
  isExistingAurotroneStateSchema(pathname);
  if (contract.recoverTaskDeliveryOrphans) {
    assertAurotroneStateSchemaRepairAllowed(pathname);
  }
  const original = fs.lstatSync(pathname);
  if (!original.isFile()) {
    throw new Error("Existing-state write requires a regular database file.");
  }
  return { env, pathname, original };
}

function createExistingAurotroneStateWriter(
  { env, pathname, original }: ReturnType<typeof prepareExistingAurotroneStateWriter>,
  contract: OneShotWriteContract,
) {
  const assertSameFile = () => {
    const current = fs.lstatSync(pathname);
    if (!current.isFile() || current.dev !== original.dev || current.ino !== original.ino) {
      throw new Error("Existing-state database generation changed.");
    }
  };
  assertSameFile();
  openAuroStateDatabaseCache.assertAurotroneStateDatabaseFreshOpenAllowedAtPath(pathname, env);
  if (isStatePostgres()) {
    return createExistingPostgresStateWriter(pathname, contract, assertSameFile);
  }
  const db = openTrackedStateDatabase(pathname, {
    existingOnly: true,
    ...(contract.recoverTaskDeliveryOrphans ? { enableForeignKeyConstraints: false } : {}),
  });
  const admission = createStateSchemaAdmission(
    `state.subset:${createHash("sha256")
      .update(
        JSON.stringify([contract.schemaSql, contract.schemaCompatibility, contract.integrityCheck]),
      )
      .digest("hex")}`,
    (value) => (typeof value === "number" ? value : undefined),
    contract.integrityCheck === undefined ? "process" : undefined,
  );
  const ensureAdditiveSchema = contract.initializeAdditiveSchema
    ? createSqliteSchemaEnsurer(() => contract.schemaSql, {
        tables: getCanonicalSqliteTableNames(contract.schemaSql),
        indexes: getCanonicalSqliteNamedIndexNames(contract.schemaSql),
      })
    : undefined;
  let closed = false;
  const close = () => {
    closed = true;
    clearNodeSqliteKyselyCacheForDatabase(db);
    closeTrackedStateDatabase(db);
  };
  return {
    run<T>(operation: ExistingWriteOperation<T>, currentOptions: ExistingWriteOptions) {
      if (closed || !db.isOpen) {
        throw new Error("Existing-state writer is closed.");
      }
      if (currentOptions.database || currentOptions.readOnly) {
        throw new Error("Existing-state writes require their own tracked writable connection.");
      }
      const currentEnv = currentOptions.env ?? process.env;
      if (resolveDatabasePath({ path: currentOptions.path, env: currentEnv }) !== pathname) {
        throw new Error("Existing-state writer cannot change its database path.");
      }
      assertSameFile();
      const existingSchema = isExistingAurotroneStateSchema(pathname);
      const busyTimeoutMs =
        currentOptions.busyTimeoutMs ?? contract.busyTimeoutMs ?? AUROTRONE_SQLITE_BUSY_TIMEOUT_MS;
      setSqliteBusyTimeout(db, busyTimeoutMs);
      admitStateSchemaFacts(db, pathname);
      const write = () =>
        runManagedStateTransaction(
          db,
          () => {
            assertSameFile();
            assertAurotroneStateWriteAllowed({
              database: db,
              databasePath: pathname,
              env: currentEnv,
            });
            const priorVersion = admission.get(db);
            const needsAdmission = priorVersion === undefined;
            if (existingSchema) {
              assertExistingAurotroneStateRuntimeSchema(db, pathname);
            }
            const validate = () =>
              assertExistingAurotroneStateSchema(
                db,
                pathname,
                needsAdmission && contract.initializeAdditiveSchema
                  ? undefined
                  : contract.schemaSql,
                contract.schemaCompatibility,
                contract.integrityCheck,
              );
            let version: number;
            let recoveryChanges: string[] = [];
            if (contract.recoverTaskDeliveryOrphans) {
              // Update admission is a live path: targeted checks only.
              recoveryChanges = recoverOrphanTaskDeliveryRows(db, pathname, false);
              version = validate();
            } else {
              version = priorVersion ?? validate();
            }
            if (needsAdmission && contract.initializeAdditiveSchema) {
              assertSqliteSchemaContains(db, pathname, contract.schemaSql, {
                ...contract.schemaCompatibility,
                allowedMissingTables: getCanonicalSqliteTableNames(contract.schemaSql),
              });
              admitSqliteSchema(db);
              ensureAdditiveSchema?.(db);
              assertSqliteSchemaContains(
                db,
                pathname,
                contract.schemaSql,
                contract.schemaCompatibility,
              );
            }
            if (needsAdmission) {
              admitSqliteSchema(db);
              admission.publish(db, version);
            }
            const value = operation({ db, path: pathname, recoveryChanges });
            assertSameFile();
            return value;
          },
          {
            beginLockFailureReporting: contract.beginLockFailureReporting,
            busyTimeoutMs,
            databaseLabel: pathname,
            operationLabel: contract.operationLabel,
          },
        );
      return contract.attributeUpdateWrite
        ? runUpdateSqliteMigration(db, pathname, write, { close })
        : write();
    },
    assertSettled() {
      assertSameFile();
      assertTransactionUsable(db);
      if (db.isOpen && db.isTransaction) {
        throw new Error("Existing-state writer retained an unsettled transaction");
      }
      if (db.isOpen) {
        assertNoActiveSqliteReaders(db, "Existing-state writer");
      }
    },
    close,
  };
}

function createExistingPostgresStateWriter(
  pathname: string,
  contract: OneShotWriteContract,
  assertSameFile: () => void,
) {
  const connection = withEngineStoreAdmission(() => openExistingStatePostgresConnection(pathname));
  if (!connection) {
    throw new Error("Existing PostgreSQL state writer requires its selected engine");
  }
  const { db } = connection.database;
  const tables = getCanonicalSqliteTableNames(contract.schemaSql);
  return {
    run<T>(operation: ExistingWriteOperation<T>, options: ExistingWriteOptions) {
      if (!db.isOpen) {
        throw new Error("Existing-state writer is closed.");
      }
      if (options.database || options.readOnly) {
        throw new Error("Existing-state writes require their own tracked writable connection.");
      }
      const env = options.env ?? process.env;
      if (resolveDatabasePath({ path: options.path, env }) !== pathname) {
        throw new Error("Existing-state writer cannot change its database path.");
      }
      let callbackEntered = false;
      return withEngineStoreAdmission(() =>
        withPostgresSchemaAdmissionRetry(
          db,
          () =>
            runManagedStateTransaction(
              db,
              () => {
                assertSameFile();
                assertAurotroneStateWriteAllowed({ database: db, databasePath: pathname, env });
                const catalog = requireStatePostgresPhysicalFacts(db).catalog;
                for (const table of tables) {
                  if (contract.initializeAdditiveSchema) {
                    ensureStatePostgresFragment(db, table);
                  } else if (
                    !catalog.some((fact) => fact.kind === "table" && fact.table === table)
                  ) {
                    throw new Error(`Existing PostgreSQL state schema is missing ${table}`);
                  }
                }
                callbackEntered = true;
                const value = operation({ db, path: pathname, recoveryChanges: [] });
                assertSameFile();
                return value;
              },
              {
                databaseLabel: pathname,
                operationLabel: contract.operationLabel,
                beginLockFailureReporting: contract.beginLockFailureReporting,
              },
            ),
          () => !callbackEntered,
        ),
      );
    },
    assertSettled() {
      assertSameFile();
      assertTransactionUsable(db);
      if (!db.isOpen) {
        throw new Error("Existing-state writer retained a closed PostgreSQL connection");
      }
      if (db.isTransaction) {
        throw new Error("Existing-state writer retained an unsettled transaction");
      }
    },
    close() {
      connection.close();
    },
  };
}
