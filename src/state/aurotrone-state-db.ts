import { existsSync } from "node:fs";
import { withEngineStoreAdmission } from "../infra/database-engine/admission-scope.js";
import { requireNativeDatabaseFile } from "../infra/database-engine/physical-facts.js";
import {
  assertStateDatabaseAccessAllowed,
  withStateDatabaseColdAdmission,
} from "../infra/gateway-state-owner.js";
import type { EngineConnection } from "../infra/sql-connection.js";
import { isPostgresSqlConnection } from "../infra/sql-connection.js";
import {
  normalizeSqliteNonNegativeInteger,
  runWithSqliteBusyTimeout,
  setSqliteBusyTimeout,
  type SqliteLockFailureReporting,
} from "../infra/sqlite-busy-timeout.js";
import { createSqliteLifecycleAggregateError } from "../infra/sqlite-lifecycle-errors.js";
import { captureSqliteReaderOwner } from "../infra/sqlite-reader-lifecycle.js";
import { resolveSqliteInspectionSignal } from "../infra/sqlite-readonly-worker-context.js";
import {
  getAdmittedSqliteSchemaFacts,
  invalidateSqliteSchemaFacts,
} from "../infra/sqlite-schema-facts.js";
import {
  openSqliteReadOnlyDatabase,
  prepareArtifactPreservingSqliteRead,
} from "../infra/sqlite-snapshot-source.js";
import { assertTransactionUsable } from "../infra/sqlite-transaction.js";
import {
  StateSchemaMutationConflictError,
  withStateDatabaseSchemaMaintenance,
  withStateDatabaseSchemaMaintenanceAsync,
} from "../infra/state-database-maintenance.js";
import { getAsyncWorkSignal } from "../shared/async-work-scope.js";
import { isArtifactPreservingStateRead } from "./artifact-preserving-state-reads.js";
import {
  getStateSchemaVersionAdmission,
  readPublishedStateSchemaVersion,
} from "./aurotrone-state-db-admission.js";
import {
  getAurotroneDatabaseMaintenanceScope,
  observeAurotroneDatabaseMaintenanceResource,
} from "./aurotrone-state-db-async-lifecycle.js";
import {
  closeAurotroneStateDatabaseByPathAsync,
  openAuroStateDatabaseCache as stateDbCache,
  recordAurotroneStateDatabaseOpenFailure,
} from "./aurotrone-state-db-cache.js";
import {
  AUROTRONE_DATABASE_SCHEMA_DOCS_URL,
  AUROTRONE_SQLITE_BUSY_TIMEOUT_MS,
  AUROTRONE_STATE_SCHEMA_VERSION,
  type AurotroneStateDatabase,
  type AurotroneStateDatabaseOptions,
  type StateWriteTransactionOptions,
} from "./aurotrone-state-db-contract.js";
import {
  repairDoctorStateSchema,
  repairDoctorStateSchemaAsync,
} from "./aurotrone-state-db-doctor-repair.js";
import { openDoctorStateSchemaReadAdmission } from "./aurotrone-state-db-doctor-schema.js";
import { assertStateFileSnapshotAllowed, isStatePostgres } from "./aurotrone-state-db-engine.js";
import { assertStateDatabaseSchemaAdmission } from "./aurotrone-state-db-existing-schema.js";
import { needsAurotroneStateDatabaseSchemaRepair } from "./aurotrone-state-db-fast-path.js";
import {
  assertAurotroneStateDatabaseForMaintenance,
  markCurrentStateSchemaVersion,
} from "./aurotrone-state-db-maintenance.js";
import {
  openUnpublishedStateDatabase,
  openUnpublishedStateDatabaseAsync,
  runStateOpenSteps,
  runStateOpenStepsAsync,
} from "./aurotrone-state-db-open.js";
import { ensureAurotroneStatePermissions } from "./aurotrone-state-db-permissions.js";
import { readOnlyStateDatabase } from "./aurotrone-state-db-read-connection.js";
import { withExistingAurotroneStateDatabaseReadOnly } from "./aurotrone-state-db-readonly.js";
import { repairStateSchema, repairStateSchemaAsync } from "./aurotrone-state-db-repair.js";
import {
  assertAurotroneStateSchemaRepairAllowed,
  isExistingAurotroneStateSchema,
  recordExistingAurotroneStateSchemaDatabase,
} from "./aurotrone-state-db-schema-policy.js";
import { ensureAurotroneStateRuntimeSchema as ensureSchema } from "./aurotrone-state-db-schema-runtime.js";
import {
  admitStateSchemaFacts,
  assertSupportedStateSchemaVersion,
  readStateSchemaContentVersion,
} from "./aurotrone-state-db-schema-version.js";
import {
  initializeNativeAurotroneStateConnection,
  withAurotroneStateStartupCheckpointConnection,
} from "./aurotrone-state-db-startup-checkpoint.js";
import { runManagedStateTransaction } from "./aurotrone-state-db-transaction.js";
import { resolveDatabasePath } from "./aurotrone-state-db.paths.js";
import { assertAurotroneStateWriteAllowedAtPath } from "./aurotrone-state-ownership-preflight.js";
import {
  assertAurotroneStateWriteAllowed,
  isAurotroneStateWriteContentionError,
} from "./aurotrone-state-ownership.js";
import { withPostgresSchemaAdmissionRetry } from "./aurotrone-state-postgres-admission.js";
import {
  readStateSchemaPublicationBlocker,
  type StateSchemaPublicationBlocker,
} from "./aurotrone-state-schema-publication.js";

export { registerAurotroneStateDatabaseLifecycleListener } from "./aurotrone-state-db-cache.js";

export { AUROTRONE_DATABASE_SCHEMA_DOCS_URL, AUROTRONE_SQLITE_BUSY_TIMEOUT_MS };
export type {
  AurotroneStateDatabase,
  AurotroneStateDatabaseOptions,
  AurotroneStateDatabaseSchemaMigration,
} from "./aurotrone-state-db-contract.js";
export { assertAurotroneStateDatabaseForMaintenance } from "./aurotrone-state-db-maintenance.js";
export { ensureAurotroneStatePermissions } from "./aurotrone-state-db-permissions.js";
export { detectAurotroneStateDatabaseSchemaMigrations } from "./aurotrone-state-db-schema-discovery.js";

const deferredStateDatabases = new WeakSet<EngineConnection>();

type StateSchemaRepairResult = { changes: string[]; warnings: string[]; failure?: unknown };

export function repairAurotroneStateDatabaseSchema(
  options: AurotroneStateDatabaseOptions & {
    versionMigrationOnly?: boolean;
    integrityCheck?: "quick" | "full";
  } = {},
): StateSchemaRepairResult {
  if (isStatePostgres()) {
    openAurotroneStateDatabase(options);
    return { changes: [], warnings: [] };
  }
  return repairDoctorStateSchema(options, options.versionMigrationOnly ? "version" : "doctor");
}

export async function repairAurotroneStateDatabaseIndexesForDoctor(
  options: AurotroneStateDatabaseOptions & { integrityCheck?: "quick" | "full" } = {},
): Promise<StateSchemaRepairResult> {
  if (isStatePostgres()) {
    await openAurotroneStateDatabaseForDoctor(options);
    return { changes: [], warnings: [] };
  }
  return repairDoctorStateSchemaAsync(options, "indexes");
}

export async function repairAurotroneStateDatabaseReadabilityForDoctor(
  options: AurotroneStateDatabaseOptions & { integrityCheck?: "quick" | "full" } = {},
): Promise<StateSchemaRepairResult> {
  if (isStatePostgres()) {
    await openAurotroneStateDatabaseForDoctor(options);
    return { changes: [], warnings: [] };
  }
  return repairDoctorStateSchemaAsync(options, "readability");
}

export async function prepareAurotroneStateDatabaseSchema(
  options: AurotroneStateDatabaseOptions & {
    integrityCheck?: "quick" | "full";
    legacyCronDefaultStoreKey?: string;
  } = {},
  mode: "automatic" | "doctor-preparation" | "doctor" = "automatic",
): Promise<StateSchemaRepairResult> {
  if (isStatePostgres()) {
    await openAurotroneStateDatabaseForDoctor(options);
    return { changes: [], warnings: [] };
  }
  const env = options.env ?? process.env;
  const pathname = resolveDatabasePath(options);
  assertAurotroneStateSchemaRepairAllowed(pathname);
  if (!existsSync(pathname)) {
    return { changes: [], warnings: [] };
  }

  const scope = mode === "automatic" ? "automatic" : "doctor";
  await assertAurotroneStateWriteAllowedAtPath({
    databasePath: pathname,
    env,
    recoverOrphanedSidecars: false,
    ...(scope === "doctor"
      ? { openStateSchemaReadAdmission: openDoctorStateSchemaReadAdmission }
      : {}),
  });
  let repairStarted = false;
  try {
    let needsRepair =
      mode === "doctor" &&
      (
        await (
          await import("./aurotrone-state-db-doctor-repair-plan.js")
        ).planAurotroneStateDatabaseDoctorRepair({ env, integrityCheck: options.integrityCheck })
      ).decision !== "none";
    if (mode === "doctor" && !needsRepair) {
      return { changes: [], warnings: [] };
    }
    if (mode === "doctor-preparation") {
      try {
        stateDbCache.assertAurotroneStateDatabaseFreshOpenAllowedAtPath(pathname, env);
      } catch {
        needsRepair = true;
      }
    }
    if (
      !needsRepair &&
      !(await needsAurotroneStateDatabaseSchemaRepair(pathname, scope, options.integrityCheck))
    ) {
      return { changes: [], warnings: [] };
    }
    repairStarted = true;
    await closeAurotroneStateDatabaseByPathAsync(pathname);
    const repairArgs: Parameters<typeof repairStateSchema> = [
      pathname,
      env,
      scope,
      options.integrityCheck,
      options.legacyCronDefaultStoreKey,
    ];
    return scope === "automatic"
      ? withStateDatabaseSchemaMaintenance({ databasePath: pathname }, () =>
          repairStateSchema(...repairArgs),
        )
      : await withStateDatabaseSchemaMaintenanceAsync({ databasePath: pathname }, () =>
          repairStateSchemaAsync(...repairArgs),
        );
  } finally {
    if (repairStarted) {
      await closeAurotroneStateDatabaseByPathAsync(pathname);
    }
  }
}

export function withAurotroneStateStartupMigrationCheckpointDatabase<T>(
  callback: (db: EngineConnection) => T,
  options: AurotroneStateDatabaseOptions & {
    atomic?: boolean;
    retireOnClose?: boolean;
    singleStatement?: true;
  } = {},
): T {
  assertAurotroneStateSchemaRepairAllowed(resolveDatabasePath(options));
  if (isStatePostgres()) {
    return withEngineStoreAdmission(() => {
      const database = openAurotroneStateDatabase(options);
      try {
        return runAurotroneStateWriteTransaction(({ db }) => callback(db), { ...options, database });
      } finally {
        if (options.retireOnClose) {
          stateDbCache.retireAurotroneStateDatabaseByPath(database.path);
        }
      }
    });
  }
  const database = getAurotroneStateDatabaseIfOpen(options);
  if (database && isPostgresSqlConnection(database.db)) {
    requireNativeDatabaseFile("postgres", "repair");
  }
  if (
    database &&
    getAdmittedSqliteSchemaFacts(database.db)?.userVersion === AUROTRONE_STATE_SCHEMA_VERSION
  ) {
    const result = runAurotroneStateWriteTransaction(
      ({ db }) => {
        if (isPostgresSqlConnection(db)) {
          requireNativeDatabaseFile("postgres", "repair");
        }
        return callback(db);
      },
      { env: options.env, path: database.path },
      {
        operationLabel: "state.startup-checkpoint.write",
        singleStatement: options.singleStatement,
      },
    );
    if (options.retireOnClose) {
      stateDbCache.retireAurotroneStateDatabaseByPath(database.path);
    }
    return result;
  }
  return withAurotroneStateStartupCheckpointConnection(callback, options, ensureSchema);
}

export function initializeNativeAurotroneStateDatabase(
  options: AurotroneStateDatabaseOptions = {},
): void {
  if (isStatePostgres()) {
    requireNativeDatabaseFile("postgres", "repair");
  }
  initializeNativeAurotroneStateConnection(options, (db, pathname, env, initialization) =>
    ensureSchema(db, pathname, env, initialization, AUROTRONE_SQLITE_BUSY_TIMEOUT_MS, true),
  );
}

export { openExistingAurotroneStateDatabaseReadOnly } from "./aurotrone-state-db-read-connection.js";

type StateDatabaseOpenStep = {
  run(): AurotroneStateDatabase;
  runAsync(): Promise<AurotroneStateDatabase>;
};

function openAurotroneStateDatabaseWithBusyTimeout(
  ...args: Parameters<typeof openStateDatabaseSteps>
): AurotroneStateDatabase {
  return runStateOpenSteps(openStateDatabaseSteps(...args));
}

type DoctorStateDatabaseOpenOptions = AurotroneStateDatabaseOptions & {
  clientCredentialMigrationFromVersion?: number;
};

export async function openAurotroneStateDatabaseForDoctor(
  options: DoctorStateDatabaseOpenOptions = {},
): Promise<AurotroneStateDatabase> {
  const signal = resolveSqliteInspectionSignal(getAsyncWorkSignal());
  await prepareArtifactPreservingSqliteRead(
    options.database?.path ?? resolveDatabasePath(options),
    signal,
  );
  return runStateOpenStepsAsync(openStateDatabaseSteps(options));
}

function* openStateDatabaseSteps(
  options: DoctorStateDatabaseOpenOptions = {},
  busyTimeoutMs = AUROTRONE_SQLITE_BUSY_TIMEOUT_MS,
  lockFailureReporting: SqliteLockFailureReporting = "report",
  remainingColdAdmissionTimeout?: () => number,
): Generator<StateDatabaseOpenStep, AurotroneStateDatabase, AurotroneStateDatabase> {
  getAurotroneDatabaseMaintenanceScope()?.assertAdmission();
  const env = options.env ?? process.env;
  const pathname = options.database?.path ?? resolveDatabasePath(options);
  if (isArtifactPreservingStateRead("agent", pathname)) {
    assertStateFileSnapshotAllowed();
    stateDbCache.assertAurotroneStateDatabaseFreshOpenAllowedAtPath(pathname, env);
    const db = openSqliteReadOnlyDatabase(pathname, { timeout: busyTimeoutMs });
    assertSupportedStateSchemaVersion(db, pathname);
    return readOnlyStateDatabase({ db, path: pathname }, () => {
      db.close();
      return true;
    });
  }
  const existingSchema = !options.database && isExistingAurotroneStateSchema(pathname);
  const cached = options.database ?? stateDbCache.getCachedAurotroneStateDatabase(pathname);
  if (cached && (options.database || cached.db.isOpen)) {
    if (!options.database) {
      stateDbCache.assertAurotroneStateDatabaseOpenAllowed(pathname);
    }
    assertStateDatabaseSchemaAdmission(cached);
    assertAurotroneStateWriteAllowed({
      database: cached.db,
      databasePath: pathname,
      env,
      schemaReady: stateDbCache.isAurotroneStateDatabaseSchemaReady(cached),
    });
    observeAurotroneDatabaseMaintenanceResource(cached.db);
    if (options.database) {
      stateDbCache.touchStateDatabase(cached);
    } else if (!existingSchema && deferredStateDatabases.has(cached.db)) {
      reconcileAurotroneStateSchemaPublication(options);
      if (
        getStateSchemaVersionAdmission(cached.db)?.userVersion === AUROTRONE_STATE_SCHEMA_VERSION
      ) {
        deferredStateDatabases.delete(cached.db);
      }
    }
    return cached;
  }
  let unpublished: AurotroneStateDatabase | undefined;
  try {
    const open = <T>(
      remaining: () => number,
      acquire: (params: Parameters<typeof openUnpublishedStateDatabase>[0]) => T,
    ) => {
      getAurotroneDatabaseMaintenanceScope()?.assertAdmission();
      stateDbCache.assertAurotroneStateDatabaseOpenAllowed(pathname);
      stateDbCache.assertAurotroneStateDatabaseFreshOpenAllowedAtPath(pathname, env);
      if (cached) {
        stateDbCache.closeStaleCachedAurotroneStateDatabase(cached);
      }
      return acquire({
        pathname,
        env,
        busyTimeoutMs: remaining(),
        lockFailureReporting,
        existingSchema,
        initializationAgentPaths: options.initializationAgentPaths,
        clientCredentialMigrationFromVersion: options.clientCredentialMigrationFromVersion,
        ensureSchema: (database, initialization, credentialCustody) =>
          ensureSchema(
            database,
            pathname,
            env,
            initialization,
            remaining(),
            false,
            undefined,
            credentialCustody,
          ),
        recordOpenFailure: recordAurotroneStateDatabaseOpenFailure,
      });
    };
    const acquire = <T>(read: (params: Parameters<typeof openUnpublishedStateDatabase>[0]) => T) =>
      remainingColdAdmissionTimeout
        ? open(remainingColdAdmissionTimeout, read)
        : withStateDatabaseColdAdmission({ databasePath: pathname, busyTimeoutMs }, (remaining) =>
            open(remaining, read),
          );
    unpublished = yield {
      run() {
        return acquire(openUnpublishedStateDatabase);
      },
      runAsync() {
        return acquire(openUnpublishedStateDatabaseAsync);
      },
    };
    resolveSqliteInspectionSignal(getAsyncWorkSignal())?.throwIfAborted();
    getAurotroneDatabaseMaintenanceScope()?.assertAdmission();
    if (!isPostgresSqlConnection(unpublished.db)) {
      setSqliteBusyTimeout(unpublished.db, busyTimeoutMs);
    }
  } catch (error) {
    if (lockFailureReporting === "report" || !isAurotroneStateWriteContentionError(error)) {
      stateDbCache.recordAurotroneStateDatabaseLifecycleOpenError(pathname, error);
    }
    if (unpublished) {
      const errors = stateDbCache.closeUnpublishedAurotroneStateDatabaseHandle(unpublished);
      if (errors.length > 0) {
        throw createSqliteLifecycleAggregateError(
          [error, ...errors],
          `Fresh Aurotrone state database open failed releasing access and closing its unpublished handle for ${pathname}.`,
          error,
        );
      }
    }
    throw error;
  }
  if (existingSchema) {
    recordExistingAurotroneStateSchemaDatabase(unpublished.db, pathname);
  }
  const database = stateDbCache.publishAurotroneStateDatabase(unpublished, env);
  try {
    if (
      !existingSchema &&
      readPublishedStateSchemaVersion(database.db) < AUROTRONE_STATE_SCHEMA_VERSION
    ) {
      deferredStateDatabases.add(database.db);
      reconcileAurotroneStateSchemaPublication(options);
    }
    return database;
  } catch (error) {
    if (database.db.isOpen && !isPostgresSqlConnection(database.db)) {
      setSqliteBusyTimeout(database.db, AUROTRONE_SQLITE_BUSY_TIMEOUT_MS);
    }
    throw error;
  }
}

export function openAurotroneStateDatabase(
  options: AurotroneStateDatabaseOptions = {},
): AurotroneStateDatabase {
  return openAurotroneStateDatabaseWithBusyTimeout(options);
}

export function reconcileAurotroneStateSchemaPublication(
  options: AurotroneStateDatabaseOptions = {},
): StateSchemaPublicationBlocker | undefined {
  if (isExistingAurotroneStateSchema(options.database?.path ?? resolveDatabasePath(options))) {
    return undefined;
  }
  const pending = withExistingAurotroneStateDatabaseReadOnly(({ db }) => {
    if (
      readPublishedStateSchemaVersion(db) >= AUROTRONE_STATE_SCHEMA_VERSION ||
      readStateSchemaContentVersion(db) < AUROTRONE_STATE_SCHEMA_VERSION
    ) {
      return undefined;
    }
    if (isPostgresSqlConnection(db)) {
      requireNativeDatabaseFile("postgres", "repair");
    }
    return { blocker: readStateSchemaPublicationBlocker(db) };
  }, options);
  if (!pending || pending.blocker) {
    return pending?.blocker;
  }
  const pathname = resolveDatabasePath(options);
  try {
    return withStateDatabaseSchemaMaintenance({ databasePath: pathname }, () =>
      runAurotroneStateWriteTransaction(
        ({ db }) => {
          if (isPostgresSqlConnection(db)) {
            requireNativeDatabaseFile("postgres", "repair");
          }
          const blocker = readStateSchemaPublicationBlocker(db);
          if (blocker) {
            return blocker;
          }
          assertAurotroneStateDatabaseForMaintenance(db, { pathname });
          markCurrentStateSchemaVersion(db);
          return undefined;
        },
        options,
        { operationLabel: "state.schema.publish" },
      ),
    );
  } catch (error) {
    if (error instanceof StateSchemaMutationConflictError) {
      return undefined;
    }
    throw error;
  }
}

export function runWithAurotroneStateBusyTimeout<T>(
  operation: (database: AurotroneStateDatabase) => T,
  options: AurotroneStateDatabaseOptions,
  busyTimeoutMs: number,
): T {
  if (
    isArtifactPreservingStateRead("agent", options.database?.path ?? resolveDatabasePath(options))
  ) {
    return operation(openAurotroneStateDatabaseWithBusyTimeout(options, busyTimeoutMs));
  }
  getAurotroneDatabaseMaintenanceScope()?.assertAdmission();
  const normalizedTimeoutMs = normalizeSqliteNonNegativeInteger(busyTimeoutMs, "busyTimeoutMs");
  const existing = options.database ?? getAurotroneStateDatabaseIfOpen(options);
  if (existing) {
    assertStateDatabaseSchemaAdmission(existing);
    const execute = () => {
      observeAurotroneDatabaseMaintenanceResource(existing.db);
      stateDbCache.touchStateDatabase(existing);
      return operation(existing);
    };
    if (isPostgresSqlConnection(existing.db)) {
      return execute();
    }
    return runWithSqliteBusyTimeout(existing.db, normalizedTimeoutMs, execute, {
      lockFailureReporting: "suppress",
    });
  }
  const opened = openAurotroneStateDatabaseWithBusyTimeout(options, normalizedTimeoutMs, "suppress");
  try {
    if (isPostgresSqlConnection(opened.db)) {
      return operation(opened);
    }
    return runWithSqliteBusyTimeout(opened.db, normalizedTimeoutMs, () => operation(opened), {
      lockFailureReporting: "suppress",
    });
  } finally {
    if (opened.db.isOpen && !isPostgresSqlConnection(opened.db)) {
      setSqliteBusyTimeout(opened.db, AUROTRONE_SQLITE_BUSY_TIMEOUT_MS);
    }
  }
}

export function runAurotroneStateWriteTransaction<T>(
  operation: (database: AurotroneStateDatabase) => T,
  options: AurotroneStateDatabaseOptions = {},
  transactionOptions: StateWriteTransactionOptions = {},
): T {
  if (
    isArtifactPreservingStateRead("agent", options.database?.path ?? resolveDatabasePath(options))
  ) {
    throw new Error("Programming error: shared-state write during artifact-preserving inspection.");
  }
  getAurotroneDatabaseMaintenanceScope()?.assertAdmission();
  const existing = options.database ?? getAurotroneStateDatabaseIfOpen(options);
  if (existing) {
    isExistingAurotroneStateSchema(existing.path, existing.db);
    if (options.database) {
      assertStateDatabaseAccessAllowed(existing.path);
    }
  }
  let database = existing;
  let callbackEntered = false;
  let committed: { database: AurotroneStateDatabase; value: T };
  const execute = (remaining?: () => number) => {
    const acquired =
      database ??
      openAurotroneStateDatabaseWithBusyTimeout(
        options,
        AUROTRONE_SQLITE_BUSY_TIMEOUT_MS,
        "report",
        remaining,
      );
    database = acquired;
    const write = () =>
      runManagedStateTransaction(
        acquired.db,
        () => {
          if (isPostgresSqlConnection(acquired.db)) {
            admitStateSchemaFacts(acquired.db, acquired.path);
          }
          assertStateDatabaseSchemaAdmission(acquired);
          if (!options.database) {
            getAurotroneStateDatabaseIfOpen(options);
          }
          assertAurotroneStateWriteAllowed({
            database: acquired.db,
            databasePath: acquired.path,
            env: options.env ?? process.env,
            schemaReady: stateDbCache.isAurotroneStateDatabaseSchemaReady(acquired),
          });
          observeAurotroneDatabaseMaintenanceResource(acquired.db);
          if (options.database) {
            stateDbCache.touchStateDatabase(acquired);
          }
          callbackEntered = true;
          return operation(acquired);
        },
        {
          databaseLabel: acquired.path,
          ...transactionOptions,
          ...(remaining ? { busyTimeoutMs: remaining() } : {}),
          operationLabel:
            transactionOptions.operationLabel ??
            captureSqliteReaderOwner()?.operation ??
            "state.write",
        },
      );
    const value = isPostgresSqlConnection(acquired.db)
      ? withPostgresSchemaAdmissionRetry(acquired.db, write, () => !callbackEntered)
      : write();
    return { database: acquired, value };
  };
  try {
    committed = existing
      ? execute()
      : withStateDatabaseColdAdmission(
          {
            databasePath: resolveDatabasePath(options),
            busyTimeoutMs: transactionOptions.busyTimeoutMs ?? AUROTRONE_SQLITE_BUSY_TIMEOUT_MS,
            canRetry() {
              if (
                callbackEntered ||
                (database && (!database.db.isOpen || database.db.isTransaction))
              ) {
                return false;
              }
              if (database) {
                assertTransactionUsable(database.db);
                if (!isPostgresSqlConnection(database.db)) {
                  invalidateSqliteSchemaFacts(database.db);
                }
                stateDbCache.closeAurotroneStateDatabaseByPath(database.path);
                database = undefined;
              }
              return true;
            },
          },
          execute,
        );
  } catch (error) {
    if (database) {
      stateDbCache.evictAurotroneStateDatabaseAfterCorruption(database, error);
    }
    throw error;
  }
  try {
    if (!isExistingAurotroneStateSchema(committed.database.path, committed.database.db)) {
      ensureAurotroneStatePermissions(committed.database.path, options.env ?? process.env);
    }
  } catch {}
  return committed.value;
}

function getAurotroneStateDatabaseIfOpen(
  options: AurotroneStateDatabaseOptions = {},
): AurotroneStateDatabase | undefined {
  const pathname = resolveDatabasePath(options);
  isExistingAurotroneStateSchema(pathname);
  const cached = stateDbCache.getCachedAurotroneStateDatabase(pathname);
  if (cached?.db.isOpen) {
    isExistingAurotroneStateSchema(cached.path, cached.db);
  }
  return cached?.db.isOpen ? cached : undefined;
}

export {
  clearAurotroneStateDatabaseOpenFailure,
  closeAurotroneStateDatabaseByPathAsync,
  closeAurotroneStateDatabase,
  closeAurotroneStateDatabaseAsync,
  isAurotroneStateDatabaseOpen,
  closeAurotroneStateDatabaseForTest,
} from "./aurotrone-state-db-cache.js";
