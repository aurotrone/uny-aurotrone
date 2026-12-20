import { existsSync } from "node:fs";
import path from "node:path";
import { isPromiseLike } from "@aurotrone/normalization-core/promise-like";
import { getSqliteRuntimeCapabilities } from "../infra/bun-sqlite-library.js";
import { enableNodeSqliteKyselyStatementCache } from "../infra/kysely-sync-cache-state.js";
import { openNodeSqliteDatabase } from "../infra/node-sqlite.js";
import { registerProcessExitCleanup } from "../infra/process-exit-cleanup.js";
import type { EngineConnection } from "../infra/sql-connection.js";
import { isPostgresSqlConnection } from "../infra/sql-connection.js";
import {
  resolveSqliteDatabaseFilePath,
  retainSqliteDatabaseAdmissionForPath,
} from "../infra/sqlite-database-admission.js";
import { isSqliteCorruptionError } from "../infra/sqlite-error-diagnostics.js";
import { SQLITE_IDLE_HANDLE_TTL_MS } from "../infra/sqlite-handle-lifecycle.js";
import { assertSqliteIntegrity } from "../infra/sqlite-integrity.js";
import {
  createSqliteLifecycleAggregateError,
  SqliteCoordinatorError,
  throwSqliteLifecycleErrors,
} from "../infra/sqlite-lifecycle-errors.js";
import { retainSnapshotTempDirectory } from "../infra/sqlite-readonly-location-cleanup.js";
import type { PreparedSqliteReadOnlyLocation } from "../infra/sqlite-readonly-location.types.js";
import { runSqliteReadOperationSync } from "../infra/sqlite-schema-facts.js";
import { prepareSqliteReadOnlyLocation } from "../infra/sqlite-snapshot-source.js";
import { acquireSqliteSnapshotReadToken } from "../infra/sqlite-snapshot-staging.js";
import { assertTransactionUsable, runSqliteReadSnapshotSync } from "../infra/sqlite-transaction.js";
import type { SqliteSchemaErrorContext } from "../infra/sqlite-user-version.js";
import { createSqliteWalReclamationResult } from "../infra/sqlite-wal-reclamation.js";
import {
  assertExistingDatabaseIdentity,
  readDatabasePathIdentitySync,
  type DatabasePathIdentity,
} from "../infra/sqlite-worker-identity.js";
import { runInDetachedAsyncContext } from "../shared/detached-async-context.js";
import {
  getAurotroneDatabaseMaintenanceScope,
  observeAurotroneDatabaseMaintenanceResource,
} from "./aurotrone-state-db-async-lifecycle.js";
import { openAuroStateDatabaseCache } from "./aurotrone-state-db-cache.js";
import {
  AUROTRONE_SQLITE_BUSY_TIMEOUT_MS,
  AUROTRONE_STATE_SCHEMA_VERSION,
  type AurotroneStateDatabaseOptions,
  type AurotroneStateDatabase,
  type AurotroneStateSchemaReadAdmission,
} from "./aurotrone-state-db-contract.js";
import {
  assertStateFileSnapshotAllowed,
  isStatePostgres,
  openExistingStatePostgresConnection,
} from "./aurotrone-state-db-engine.js";
import { assertExistingAurotroneStateRuntimeSchema } from "./aurotrone-state-db-existing-schema.js";
import { openTrackedStateDatabaseResult } from "./aurotrone-state-db-handle.js";
import {
  invalidateAurotroneStateRuntimeIntegrity,
  type AurotroneStateIntegrityPolicy,
} from "./aurotrone-state-db-integrity-admission.js";
import { assertAurotroneStateDatabaseForMaintenance } from "./aurotrone-state-db-maintenance.js";
import { assertStateReadSchemaForPolicy } from "./aurotrone-state-db-read-schema.js";
import { isExistingAurotroneStateSchema } from "./aurotrone-state-db-schema-policy.js";
import {
  admitStateSchemaFacts,
  assertSupportedStateSchemaVersion,
  readStateSchemaContentVersion,
  type StateSchemaContentVersionRowReader,
} from "./aurotrone-state-db-schema-version.js";
import { resolveDatabasePath } from "./aurotrone-state-db.paths.js";
import { hasAdmittedMaintenanceLiveAuthorityReads } from "./aurotrone-state-maintenance-context.js";
import { withPostgresSchemaAdmissionRetry } from "./aurotrone-state-postgres-admission.js";
import { postgresStateReadSnapshot } from "./aurotrone-state-postgres-snapshot-context.js";
import type { AurotroneStateReadOnlyDatabase } from "./aurotrone-state-read.types.js";

export type AurotroneStateReadConnection = {
  database: { db: EngineConnection; path: string };
  snapshotSource?: {
    retain(): {
      location: string;
      cleanupRoot?: string;
      release(): Promise<void>;
    };
  };
  close: (retain?: boolean) => boolean;
};

type StateReadSource =
  | string
  | PreparedSqliteReadOnlyLocation
  | { location: string; connection: AurotroneStateReadConnection };

type RetainedReader = {
  connection: AurotroneStateReadConnection;
  identity: DatabasePathIdentity;
  quarantineAdmission?: ReturnType<typeof retainSqliteDatabaseAdmissionForPath>;
  retiring: boolean;
  borrowed: boolean;
  idleTimer?: ReturnType<typeof setTimeout>;
};
const retainedReaders = new Map<string, RetainedReader>();
const corruptedReaders = new WeakSet<EngineConnection>();
let unregisterExitClose: (() => void) | undefined;

function retireReader(reader: RetainedReader): void {
  if (retainedReaders.get(reader.identity.key) !== reader) {
    return;
  }
  clearTimeout(reader.idleTimer);
  reader.idleTimer = undefined;
  reader.retiring = true;
  reader.connection.close();
  reader.quarantineAdmission?.release();
  retainedReaders.delete(reader.identity.key);
  if (!retainedReaders.size) {
    unregisterExitClose?.();
    unregisterExitClose = undefined;
  }
}

function scheduleReaderRetirement(reader: RetainedReader): void {
  if (
    !getSqliteRuntimeCapabilities().explicitSqliteCloseReleasesNativeResources ||
    retainedReaders.get(reader.identity.key) !== reader
  ) {
    return;
  }
  reader.idleTimer ??= runInDetachedAsyncContext(() =>
    setTimeout(() => {
      try {
        retireReader(reader);
      } catch (error) {
        process.emitWarning(`Idle shared-state reader cleanup failed: ${String(error)}`);
        scheduleReaderRetirement(reader);
      }
    }, SQLITE_IDLE_HANDLE_TTL_MS).unref(),
  );
  reader.idleTimer.refresh();
}

function closeMatchingStateReaders(matches: (reader: RetainedReader) => boolean): void {
  const errors: unknown[] = [];
  for (const reader of retainedReaders.values()) {
    if (matches(reader)) {
      try {
        retireReader(reader);
      } catch (error) {
        errors.push(error);
      }
    }
  }
  throwSqliteLifecycleErrors(errors, "Retained shared-state reader cleanup failed.");
}

export function closeRetainedAurotroneStateReadConnections(identity?: string): void {
  closeMatchingStateReaders((reader) => identity === undefined || reader.identity.key === identity);
}

export function closeIdleAurotroneStateReadConnections(): void {
  closeMatchingStateReaders((reader) => !reader.borrowed);
}

function borrowStateReadConnection(
  pathname: string,
  expectedIdentity?: string,
  quarantineStorePath?: string,
): AurotroneStateSettledRead<AurotroneStateReadConnection> {
  if (isStatePostgres()) {
    return openStateReadConnectionResult(pathname, pathname, expectedIdentity, undefined, true);
  }
  isExistingAurotroneStateSchema(pathname);
  const identity = readDatabasePathIdentitySync(pathname);
  if (expectedIdentity !== undefined) {
    assertExistingDatabaseIdentity(pathname, expectedIdentity);
  }
  for (const previous of retainedReaders.values()) {
    if (
      previous.identity.canonicalPath === identity.canonicalPath &&
      previous.identity.key !== identity.key
    ) {
      retireReader(previous);
    }
  }
  if (!identity.key.startsWith("file:")) {
    return openStateReadConnectionResult(pathname, pathname, expectedIdentity);
  }
  let reader = retainedReaders.get(identity.key);
  if (reader?.retiring || (reader && !reader.connection.database.db.isOpen)) {
    retireReader(reader);
    reader = undefined;
  }
  if (reader?.borrowed) {
    return openStateReadConnectionResult(pathname, pathname, identity.key);
  }
  if (!reader) {
    const opening = openStateReadConnectionResult(pathname, pathname, identity.key);
    if (opening.status === "unavailable") {
      return opening;
    }
    reader = { connection: opening.value, identity, retiring: false, borrowed: false };
    retainedReaders.set(identity.key, reader);
    unregisterExitClose ??= registerProcessExitCleanup(closeRetainedAurotroneStateReadConnections);
  }
  const retained = reader;
  if (
    retained.quarantineAdmission?.location !== quarantineStorePath ||
    !retained.quarantineAdmission?.isCurrent()
  ) {
    retained.quarantineAdmission?.release();
    retained.quarantineAdmission = undefined;
    try {
      retained.quarantineAdmission = quarantineStorePath
        ? retainSqliteDatabaseAdmissionForPath(quarantineStorePath)
        : undefined;
    } catch {}
  }
  observeAurotroneDatabaseMaintenanceResource(retained);
  retained.borrowed = true;
  return {
    status: "available",
    value: {
      database: { db: retained.connection.database.db, path: pathname },
      close(keep) {
        retained.borrowed = false;
        if (
          keep &&
          retained.connection.database.db.isOpen &&
          !retained.connection.database.db.isTransaction
        ) {
          scheduleReaderRetirement(retained);
        } else {
          retireReader(retained);
        }
        return true;
      },
    },
  };
}

class SnapshotCleanupIncompleteError extends Error {}

export type AurotroneStateSettledRead<T> =
  | { status: "available"; value: T }
  | { status: "unavailable"; error: unknown };

export function assertStateReadSchema(
  database: EngineConnection,
  pathname: string,
  integrityPolicy?: AurotroneStateIntegrityPolicy,
  context: SqliteSchemaErrorContext = "runtime",
): void {
  assertStateReadSchemaForPolicy(
    database,
    pathname,
    isExistingAurotroneStateSchema(pathname, database),
    integrityPolicy,
    undefined,
    context,
  );
}

export function withAurotroneStateReadOnlyLocation<T>(
  operation: (database: AurotroneStateReadOnlyDatabase) => T,
  pathname: string,
  source: StateReadSource,
  openStateSchemaReadAdmission?: AurotroneStateSchemaReadAdmission,
  expectedIdentity?: string,
  snapshotRoot?: string,
  retainConnection = false,
  readContentVersionRow?: StateSchemaContentVersionRowReader,
  quarantineStorePath?: string,
): T {
  const result = readAurotroneStateReadOnlyLocation(
    operation,
    pathname,
    source,
    openStateSchemaReadAdmission,
    expectedIdentity,
    snapshotRoot,
    retainConnection,
    readContentVersionRow,
    quarantineStorePath,
  );
  if (result.status === "unavailable") {
    throw result.error;
  }
  return result.value;
}

export function readAurotroneStateReadOnlyLocation<T>(
  operation: (database: AurotroneStateReadOnlyDatabase) => T,
  pathname: string,
  source: StateReadSource,
  openStateSchemaReadAdmission?: AurotroneStateSchemaReadAdmission,
  expectedIdentity?: string,
  snapshotRoot?: string,
  retainConnection = false,
  readContentVersionRow?: StateSchemaContentVersionRowReader,
  quarantineStorePath?: string,
): AurotroneStateSettledRead<T> {
  const retained =
    typeof source !== "string" && "connection" in source ? source.connection : undefined;
  const ownedSource =
    typeof source !== "string" && "connection" in source ? source.location : source;
  const opening = retained
    ? ({ status: "available", value: retained } as const)
    : retainConnection && ownedSource === pathname && !snapshotRoot
      ? borrowStateReadConnection(pathname, expectedIdentity, quarantineStorePath)
      : openStateReadConnectionResult(pathname, ownedSource, expectedIdentity, snapshotRoot, true);
  if (opening.status === "unavailable") {
    return opening;
  }
  const opened = opening.value;
  const errors: unknown[] = [];
  let closeAdmission: (() => void) | undefined;
  let result!: AurotroneStateSettledRead<T>;
  try {
    if (openStateSchemaReadAdmission && !isPostgresSqlConnection(opened.database.db)) {
      closeAdmission = openStateSchemaReadAdmission(opened.database.db);
    }
    const existingSchema = isExistingAurotroneStateSchema(pathname, opened.database.db);
    const context = openStateSchemaReadAdmission ? "doctor-maintenance" : "runtime";
    try {
      let operationStarted = false;
      const snapshot = postgresStateReadSnapshot.getStore();
      const read = () =>
        runSqliteReadOperationSync(opened.database.db, () => {
          admitStateSchemaFacts(opened.database.db, pathname, context);
          assertStateReadSchemaForPolicy(
            opened.database.db,
            pathname,
            existingSchema,
            undefined,
            readContentVersionRow,
            context,
          );
          operationStarted = true;
          const value = operation(opened.database);
          if (ownedSource === pathname && isPromiseLike(value)) {
            throw new SqliteCoordinatorError("SQLite source read must remain synchronous");
          }
          return value;
        });
      const readTransaction = () =>
        isPostgresSqlConnection(opened.database.db)
          ? opened.database.db.runTransaction(
              () => {
                if (snapshot?.path === pathname) {
                  // sqlite-allow-raw: PostgreSQL imports the retained worker's MVCC snapshot before any read.
                  opened.database.db.exec(
                    `SET TRANSACTION SNAPSHOT '${snapshot.snapshot.replaceAll("'", "''")}'`,
                  );
                }
                return read();
              },
              undefined,
              true,
            )
          : retained && ownedSource === pathname
            ? runSqliteReadSnapshotSync(opened.database.db, read)
            : read();
      const value = withPostgresSchemaAdmissionRetry(
        opened.database.db,
        readTransaction,
        () => !operationStarted && snapshot?.path !== pathname,
      );
      result = { status: "available", value };
    } catch (error) {
      if (!isPostgresSqlConnection(opened.database.db) && isSqliteCorruptionError(error)) {
        invalidateAurotroneStateRuntimeIntegrity(opened.database.db);
        corruptedReaders.add(opened.database.db);
      }
      result = { status: "unavailable", error };
    }
    assertTransactionUsable(opened.database.db);
  } catch (error) {
    errors.push(error);
  }
  try {
    closeAdmission?.();
  } catch (error) {
    errors.push(error);
  }
  try {
    const allowDeferredSnapshotCleanup =
      typeof source !== "string" &&
      errors.length === 0 &&
      result?.status === "available" &&
      !getSqliteRuntimeCapabilities().explicitSqliteCloseReleasesNativeResources;
    if (
      !retained &&
      !opened.close(
        errors.length === 0 &&
          result?.status === "available" &&
          !corruptedReaders.has(opened.database.db),
      ) &&
      !allowDeferredSnapshotCleanup
    ) {
      throw new SnapshotCleanupIncompleteError("Shared-state snapshot cleanup is incomplete.");
    }
  } catch (error) {
    errors.push(error);
  }
  if (errors.length) {
    if (result?.status === "unavailable" && !errors.includes(result.error)) {
      errors.unshift(result.error);
    }
    throwSqliteLifecycleErrors(errors, "Shared-state read and reader cleanup failed.");
  }
  return result;
}

export function openAurotroneStateReadOnlyLocation(
  pathname: string,
  source: string | PreparedSqliteReadOnlyLocation,
) {
  const connection = openAurotroneStateReadConnection(pathname, source);
  try {
    runSqliteReadOperationSync(connection.database.db, () => {
      admitStateSchemaFacts(connection.database.db, pathname);
      assertStateReadSchema(connection.database.db, pathname);
    });
  } catch (error) {
    try {
      connection.close();
    } catch (cleanupError) {
      throwSqliteLifecycleErrors(
        [error, cleanupError],
        "Shared-state reader admission and cleanup failed.",
      );
    }
    throw error;
  }
  return connection;
}

export function openAurotroneStateReadConnection(
  pathname: string,
  source: string | PreparedSqliteReadOnlyLocation,
  expectedIdentity?: string,
  snapshotRoot?: string,
): AurotroneStateReadConnection {
  const result = openStateReadConnectionResult(pathname, source, expectedIdentity, snapshotRoot);
  if (result.status === "unavailable") {
    throw result.error;
  }
  return result.value;
}

function openStateReadConnectionResult(
  pathname: string,
  source: string | PreparedSqliteReadOnlyLocation,
  expectedIdentity?: string,
  snapshotRoot?: string,
  checkSchemaPolicy = false,
): AurotroneStateSettledRead<AurotroneStateReadConnection> {
  const snapshot = typeof source === "string" ? undefined : source;
  const location = typeof source === "string" ? source : source.location;
  const physicalLocation = resolveSqliteDatabaseFilePath(location);
  const options = { readOnly: true, timeout: AUROTRONE_SQLITE_BUSY_TIMEOUT_MS };
  let releaseToken: (() => void) | undefined;
  const cleanupFailedOpen = (error: unknown) => {
    const errors = [error];
    try {
      releaseToken?.();
    } catch (cleanupError) {
      errors.push(cleanupError);
    }
    try {
      if (snapshot && !snapshot.cleanup()) {
        errors.push(
          new SnapshotCleanupIncompleteError("Shared-state snapshot cleanup is incomplete."),
        );
      }
    } catch (cleanupError) {
      errors.push(cleanupError);
    }
    if (errors.length > 1) {
      throw createSqliteLifecycleAggregateError(
        errors,
        "Shared-state reader open and cleanup failed.",
        error,
      );
    }
  };
  let native: ReturnType<typeof openTrackedStateDatabaseResult>;
  try {
    if (isStatePostgres()) {
      if (source !== pathname || snapshotRoot) {
        assertStateFileSnapshotAllowed();
      }
      if (checkSchemaPolicy) {
        isExistingAurotroneStateSchema(pathname);
      }
      const postgres = openExistingStatePostgresConnection(pathname, expectedIdentity);
      if (postgres) {
        return { status: "available", value: postgres };
      }
    }
    if (expectedIdentity !== undefined) {
      assertExistingDatabaseIdentity(physicalLocation, expectedIdentity);
    }
    releaseToken = snapshotRoot ? acquireSqliteSnapshotReadToken(snapshotRoot) : undefined;
    if (checkSchemaPolicy) {
      isExistingAurotroneStateSchema(pathname);
    }
    if (location === pathname) {
      native = openTrackedStateDatabaseResult(pathname, options);
    } else {
      try {
        native = { status: "available", database: openNodeSqliteDatabase(location, options) };
      } catch (error) {
        native = { status: "unavailable", error };
      }
    }
  } catch (error) {
    cleanupFailedOpen(error);
    throw error;
  }
  if (native.status === "unavailable") {
    cleanupFailedOpen(native.error);
    return native;
  }
  const db = native.database;
  let closed = false;
  let closing = false;
  let snapshotReaders = 0;
  const database = {
    db,
    path: pathname,
    afterClose: (): undefined => {
      releaseToken?.();
      if (snapshot && snapshotReaders === 0 && !snapshot.cleanup()) {
        throw new SnapshotCleanupIncompleteError("Shared-state snapshot cleanup is incomplete.");
      }
      return undefined;
    },
  };
  const connection: AurotroneStateReadConnection = {
    database: { db, path: pathname },
    snapshotSource: snapshot
      ? {
          retain() {
            if (closing || closed) {
              throw new Error("Shared-state snapshot source is closing or closed");
            }
            const release = retainSnapshotTempDirectory(
              snapshot.cleanupRoot ?? path.dirname(snapshot.location),
            );
            snapshotReaders++;
            let released = false;
            return {
              location: snapshot.location,
              cleanupRoot: snapshot.cleanupRoot,
              async release() {
                if (!released) {
                  released = true;
                  release();
                  snapshotReaders--;
                }
                if (closed && snapshotReaders === 0 && !(await snapshot.cleanupAsync())) {
                  throw new SnapshotCleanupIncompleteError(
                    "Shared-state snapshot cleanup is incomplete.",
                  );
                }
              },
            };
          },
        }
      : undefined,
    close() {
      if (closed) {
        return false;
      }
      closing = true;
      const errors = openAuroStateDatabaseCache.closeAurotroneStateDatabaseHandle(database);
      if (errors.length === 1 && errors[0] instanceof SnapshotCleanupIncompleteError) {
        return false;
      }
      throwSqliteLifecycleErrors(errors, "Shared-state reader cleanup failed.");
      closed = true;
      return true;
    },
  };
  try {
    enableNodeSqliteKyselyStatementCache(db);
    if (expectedIdentity !== undefined) {
      assertExistingDatabaseIdentity(physicalLocation, expectedIdentity);
    }
  } catch (error) {
    try {
      if (!connection.close()) {
        throw new SnapshotCleanupIncompleteError("Shared-state snapshot cleanup is incomplete.");
      }
    } catch (cleanupError) {
      throw createSqliteLifecycleAggregateError(
        [error, cleanupError],
        "Shared-state reader identity and cleanup failed.",
        error,
      );
    }
    throw error;
  }
  return { status: "available", value: connection };
}

export function readOnlyStateDatabase(
  database: Pick<AurotroneStateDatabase, "db" | "path">,
  close: () => boolean,
): AurotroneStateDatabase {
  return {
    ...database,
    walMaintenance: {
      checkpoint: () => false,
      stop: async () => {},
      reclaimFreePages: createSqliteWalReclamationResult,
      close,
    },
  };
}

export async function openExistingAurotroneStateDatabaseReadOnly(
  options: AurotroneStateDatabaseOptions & {
    requireCanonicalSchema?: boolean;
    integrityCheck?: "quick" | "full";
  } = {},
): Promise<AurotroneStateDatabase | undefined> {
  const pathname = resolveDatabasePath(options);
  isExistingAurotroneStateSchema(pathname);
  if (!existsSync(pathname)) {
    return undefined;
  }
  openAuroStateDatabaseCache.assertAurotroneStateDatabaseFreshOpenAllowedAtPath(
    pathname,
    options.env ?? process.env,
  );
  const maintenance = getAurotroneDatabaseMaintenanceScope();
  const prepared =
    isStatePostgres() ||
    (maintenance && hasAdmittedMaintenanceLiveAuthorityReads(maintenance, pathname))
      ? pathname
      : await prepareSqliteReadOnlyLocation(pathname);
  const connection = openAurotroneStateReadConnection(pathname, prepared);
  const { db } = connection.database;
  try {
    if (isPostgresSqlConnection(db)) {
      assertSupportedStateSchemaVersion(db, pathname);
    } else if (isExistingAurotroneStateSchema(pathname, db) || options.requireCanonicalSchema) {
      assertExistingAurotroneStateRuntimeSchema(db, pathname);
    } else {
      assertSupportedStateSchemaVersion(db, pathname);
      if (options.integrityCheck) {
        assertSqliteIntegrity(db, pathname, { check: options.integrityCheck });
      }
      if (readStateSchemaContentVersion(db) >= AUROTRONE_STATE_SCHEMA_VERSION) {
        assertAurotroneStateDatabaseForMaintenance(db, { pathname });
      }
    }
  } catch (error) {
    try {
      connection.close();
    } catch {}
    throw error;
  }
  return readOnlyStateDatabase(connection.database, connection.close);
}
