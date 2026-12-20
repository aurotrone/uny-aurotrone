import {
  assertStateDatabaseAccessAllowed,
  assertStateDatabaseReadAllowed,
  type PreparedStateDatabaseReadAccess,
} from "../infra/gateway-state-owner.js";
import { registerNodeSqliteKyselyQueryErrorHandler } from "../infra/kysely-sync-cache-state.js";
import { registerProcessExitCleanup } from "../infra/process-exit-cleanup.js";
import { isPostgresSqlConnection, type EngineConnection } from "../infra/sql-connection.js";
import {
  observeSqliteDatabaseAdmissionLocation,
  retireSqliteDatabaseDescriptorCustody,
} from "../infra/sqlite-database-admission.js";
import { isSqliteCorruptionError } from "../infra/sqlite-error-diagnostics.js";
import { throwSqliteLifecycleErrors } from "../infra/sqlite-lifecycle-errors.js";
import { createSqliteTerminalOpenLatch } from "../infra/sqlite-terminal-open-latch.js";
import type { DatabasePathIdentity } from "../infra/sqlite-worker-identity.js";
import { readGlobalSingleton, resolveGlobalSingleton } from "../shared/global-singleton.js";
import { AurotroneQuarantineReadCleanupError } from "./aurotrone-quarantine-error.js";
import { readAurotroneDatabaseQuarantineFailure } from "./aurotrone-quarantine-store.js";
import {
  createAurotroneStateDatabaseAsyncLifecycle,
  getAurotroneDatabaseMaintenanceScope,
  isAurotroneDatabaseMaintenanceResourceOwned,
  observeAurotroneDatabaseMaintenanceResource,
  type AurotroneStateDatabaseReadAdmission,
} from "./aurotrone-state-db-async-lifecycle.js";
import {
  assertStateDatabaseBorrowersReleased,
  createStateDatabaseRetainer,
  joinStateDatabaseBorrowersReleased,
  type StateDatabaseBorrowers,
} from "./aurotrone-state-db-borrow.js";
import { createStateDatabaseCacheAdmission } from "./aurotrone-state-db-cache.admission.js";
import { createStateDatabaseIdleRetirement } from "./aurotrone-state-db-cache.idle.js";
import type { StateDatabaseLifecycle } from "./aurotrone-state-db-cache.types.js";
import { createStateDatabaseWalOwner } from "./aurotrone-state-db-cache.wal.js";
import {
  STATE_DATABASE_LIFECYCLE_KEY,
  type AurotroneStateDatabase,
  type AurotroneStateDatabaseCloseOptions,
  type AurotroneStateDatabaseLifecycleEvent,
  type StateDatabaseHandle,
} from "./aurotrone-state-db-contract.js";
import {
  closeStateDatabaseHandle,
  readTrackedStateDatabaseIdentity,
} from "./aurotrone-state-db-handle.js";
import { invalidateAurotroneStateRuntimeIntegrity } from "./aurotrone-state-db-integrity-admission.js";
import { retainSqliteDatabaseRemovalExclusion } from "./aurotrone-state-db-removal-exclusion.js";
import { assertExistingAurotroneStateSchemaCacheAdmission } from "./aurotrone-state-db-schema-policy.js";
import { openAuroStateSnapshotOwners } from "./aurotrone-state-db-snapshot-owner.js";
import { resolveDatabasePath } from "./aurotrone-state-db.paths.js";
import type { AurotroneStateWorkerContext } from "./aurotrone-state-worker-context.types.js";

const stateDatabaseLifecycle = resolveGlobalSingleton<StateDatabaseLifecycle>(
  STATE_DATABASE_LIFECYCLE_KEY,
  () => ({
    cachedDatabases: new Map<string, AurotroneStateDatabase>(),
    retainedDatabaseHandles: new Map<EngineConnection, StateDatabaseHandle>(),
    idleTimers: new WeakMap(),
    idleReferences: new WeakMap(),
    unregisterRetainedExitClose: undefined,
    databaseIdentities: new WeakMap<EngineConnection, DatabasePathIdentity>(),
    borrowers: new WeakMap<EngineConnection, StateDatabaseBorrowers>(),
    databaseLifecycleListeners: new Set<(event: AurotroneStateDatabaseLifecycleEvent) => void>(),
    terminalOpenLatch: createSqliteTerminalOpenLatch({
      closeByPath: (pathname, error) => cacheAdmission.closeTerminalFailure(pathname, error),
    }),
    asyncResources: createAurotroneStateDatabaseAsyncLifecycle(),
  }),
  () => closeAurotroneStateDatabaseAsync(),
  "shared-state",
);
const {
  cachedDatabases,
  retainedDatabaseHandles,
  idleTimers,
  idleReferences,
  databaseIdentities,
  borrowers,
  databaseLifecycleListeners,
  terminalOpenLatch,
  asyncResources,
} = stateDatabaseLifecycle;

const { touch: touchStateDatabase, retain: retainAurotroneStateDatabaseForIdle } =
  createStateDatabaseIdleRetirement(stateDatabaseLifecycle, retireAurotroneStateDatabaseHandle);
const {
  register: registerStateDatabaseWalAdmission,
  readHealth: readAurotroneStateWalHealth,
  ownRetirement: ownStateDatabaseRetirement,
  stop: stopAurotroneStateDatabaseMaintenance,
} = createStateDatabaseWalOwner(
  stateDatabaseLifecycle,
  retainAurotroneStateDatabaseForIdle,
  requireAurotroneStateDatabaseIdentity,
);
export { readAurotroneStateWalHealth, retainAurotroneStateDatabaseForIdle };

function notifyAurotroneStateDatabaseLifecycle(event: AurotroneStateDatabaseLifecycleEvent): void {
  const notification =
    event.kind === "open-error"
      ? { ...event, identity: event.identity ?? asyncResources.knownIdentity(event.path) }
      : event;
  for (const listener of databaseLifecycleListeners) {
    listener(notification);
  }
}

function notifyAurotroneStateDatabaseClosed(database: StateDatabaseHandle): void {
  notifyAurotroneStateDatabaseLifecycle({
    kind: "closed",
    path: database.path,
    identity: requireAurotroneStateDatabaseIdentity(database),
  });
}

export function requireAurotroneStateDatabaseIdentity(
  database: Pick<StateDatabaseHandle, "db">,
): DatabasePathIdentity {
  const identity = databaseIdentities.get(database.db);
  if (!identity) {
    throw new Error("Published shared-state owner has no recorded database identity");
  }
  return identity;
}

const cacheAdmission = createStateDatabaseCacheAdmission({
  cachedDatabases,
  evict: evictCachedAurotroneStateDatabase,
  invalidate: (pathname) => asyncResources.invalidate(pathname),
  notifyTerminalFailure: (pathname, error) =>
    notifyAurotroneStateDatabaseLifecycle({
      kind: "terminal-failure",
      path: pathname,
      error,
      identity: asyncResources.knownIdentity(pathname),
    }),
});

export function registerAurotroneStateDatabaseLifecycleListener(
  listener: (event: AurotroneStateDatabaseLifecycleEvent) => void,
): () => void {
  databaseLifecycleListeners.add(listener);
  for (const database of cachedDatabases.values()) {
    if (database.db.isOpen) {
      listener({
        kind: "opened",
        database,
        identity: requireAurotroneStateDatabaseIdentity(database),
      });
    }
  }
  return () => databaseLifecycleListeners.delete(listener);
}

export function registerAurotroneStatePathCacheInvalidation<Key, Value extends { path: string }>(
  cache: Map<Key, Value>,
): () => void {
  return registerAurotroneStateDatabaseLifecycleListener((event) => {
    if (event.kind !== "opened") {
      for (const [key, value] of cache) {
        if (value.path === (event.identity?.canonicalPath ?? event.path)) {
          cache.delete(key);
        }
      }
    }
  });
}

function retainStateDatabaseClose(database: StateDatabaseHandle): void {
  retainedDatabaseHandles.set(database.db, database);
  stateDatabaseLifecycle.unregisterRetainedExitClose ??= registerProcessExitCleanup(
    closeAurotroneStateDatabase,
  );
}

function ownMaintenanceStateDatabaseHandle(database: StateDatabaseHandle): void {
  getAurotroneDatabaseMaintenanceScope()?.own(database.db, "shared-handles", async () => {
    const closingScope = getAurotroneDatabaseMaintenanceScope();
    if (!closingScope || !isAurotroneDatabaseMaintenanceResourceOwned(database.db, closingScope)) {
      return;
    }
    if (
      cachedDatabases.get(database.path) === database ||
      retainedDatabaseHandles.get(database.db) === database
    ) {
      await database.walMaintenance?.stop();
      if (
        isAurotroneDatabaseMaintenanceResourceOwned(database.db, closingScope) &&
        (cachedDatabases.get(database.path) === database ||
          retainedDatabaseHandles.get(database.db) === database)
      ) {
        retireAurotroneStateDatabaseHandle(database, false);
      }
    }
  });
}

function closeUnpublishedAurotroneStateDatabaseHandle(database: StateDatabaseHandle): unknown[] {
  const errors = closeAurotroneStateDatabaseHandle(database);
  if (retainedDatabaseHandles.get(database.db) === database) {
    ownMaintenanceStateDatabaseHandle(database);
  }
  return errors;
}

export const {
  retain: retainAurotroneStateDatabase,
  borrowForRead: borrowAurotroneStateDatabaseForAsyncRead,
  retainForIndependentRead: retainAurotroneStateDatabaseForIndependentRead,
} = createStateDatabaseRetainer(stateDatabaseLifecycle, {
  assertOpen(pathname, ownership, access) {
    assertAurotroneStateDatabaseOpenAllowed(pathname, ownership, access);
    assertExistingAurotroneStateSchemaCacheAdmission(pathname, stateDatabaseLifecycle);
  },
  capture: (pathname) => asyncResources.capture(pathname),
  retire: retireAurotroneStateDatabaseHandle,
  retainFailed: retainStateDatabaseClose,
  ownRetirement: ownStateDatabaseRetirement,
  touch: touchStateDatabase,
});

function closeAurotroneStateDatabaseHandle(
  database: StateDatabaseHandle,
  options?: Parameters<AurotroneStateDatabase["walMaintenance"]["close"]>[0],
): unknown[] {
  clearTimeout(idleTimers.get(database.db));
  idleTimers.delete(database.db);
  try {
    assertStateDatabaseBorrowersReleased(borrowers.get(database.db), database.path);
  } catch (error) {
    const owner = borrowers.get(database.db);
    if (owner) {
      owner.retiring = true;
      owner.retirement = {
        ordinary: true,
        isCurrent: () => true,
        retire: () => {
          throwSqliteLifecycleErrors(
            closeAurotroneStateDatabaseHandle(database, options),
            `Aurotrone state database cleanup failed for ${database.path}.`,
          );
          owner.cleanupComplete = true;
          borrowers.delete(database.db);
        },
      };
    }
    retainStateDatabaseClose(database);
    return [error];
  }
  idleReferences.delete(database.db);
  openAuroStateSnapshotOwners.release(database.db);
  const { errors, cleanupPending } = closeStateDatabaseHandle(database, options);
  if (database.db.isOpen || cleanupPending) {
    retainStateDatabaseClose(database);
  } else {
    retainedDatabaseHandles.delete(database.db);
  }
  if (cachedDatabases.get(database.path)?.db === database.db) {
    cachedDatabases.delete(database.path);
  }
  if (retainedDatabaseHandles.size === 0) {
    stateDatabaseLifecycle.unregisterRetainedExitClose?.();
    stateDatabaseLifecycle.unregisterRetainedExitClose = undefined;
  }
  return errors;
}

function evictCachedAurotroneStateDatabase(database: AurotroneStateDatabase): boolean {
  if (!isPostgresSqlConnection(database.db)) {
    invalidateAurotroneStateRuntimeIntegrity(database.db);
  }
  if (cachedDatabases.get(database.path) !== database) {
    return false;
  }
  asyncResources.invalidate(database.path);
  cachedDatabases.delete(database.path);
  notifyAurotroneStateDatabaseClosed(database);
  closeAurotroneStateDatabaseHandle(database, { checkpointMode: "PASSIVE" });
  return true;
}

function evictAurotroneStateDatabaseAfterCorruption(
  database: AurotroneStateDatabase,
  error: unknown,
): boolean {
  return isSqliteCorruptionError(error) && evictCachedAurotroneStateDatabase(database);
}

function publishAurotroneStateDatabase(
  database: AurotroneStateDatabase,
  env: NodeJS.ProcessEnv,
): AurotroneStateDatabase {
  const { db, path: pathname } = database;
  const { identity, admission } = asyncResources.publish(pathname);
  databaseIdentities.set(db, readTrackedStateDatabaseIdentity(db) ?? identity);
  cachedDatabases.set(pathname, database);
  registerStateDatabaseWalAdmission(database, identity, admission, env);
  touchStateDatabase(database);
  openAuroStateSnapshotOwners.register(database, () => cachedDatabases.get(pathname));
  ownMaintenanceStateDatabaseHandle(database);
  notifyAurotroneStateDatabaseLifecycle({ kind: "opened", database, identity });
  if (!isPostgresSqlConnection(db)) {
    registerNodeSqliteKyselyQueryErrorHandler(db, (error) => {
      if (!db.isTransaction && isSqliteCorruptionError(error)) {
        evictCachedAurotroneStateDatabase(database);
      }
    });
  }
  terminalOpenLatch.clear(pathname);
  return database;
}

function getCachedAurotroneStateDatabase(
  pathname: string,
  options?: { readOnly: true },
): AurotroneStateDatabase | undefined {
  const resolvedPath = resolveDatabasePath({ path: pathname });
  const runtimeFailure = terminalOpenLatch.get(resolvedPath);
  if (runtimeFailure) {
    throw runtimeFailure;
  }
  const database = readCachedAurotroneStateDatabase(resolvedPath, options?.readOnly === true);
  if (database) {
    touchStateDatabase(database);
  }
  return database;
}

function readCachedAurotroneStateDatabase(
  resolvedPath: string,
  readOnly: boolean,
): AurotroneStateDatabase | undefined {
  const maintenance = getAurotroneDatabaseMaintenanceScope();
  if (readOnly) {
    maintenance?.assertReadAdmission();
  } else {
    maintenance?.assertAdmission();
  }
  assertExistingAurotroneStateSchemaCacheAdmission(resolvedPath, stateDatabaseLifecycle);
  const database = cachedDatabases.get(resolvedPath);
  if (database && borrowers.get(database.db)?.retiring) {
    throw new Error(`Aurotrone state database native borrower cleanup is pending: ${resolvedPath}`);
  }
  return database;
}

export function prepareAurotroneStateCachedRead(pathname: string) {
  const resolvedPath = resolveDatabasePath({ path: pathname });
  getCachedAurotroneStateDatabase(resolvedPath, { readOnly: true });
  const admission = asyncResources.capture(resolvedPath);
  return () => {
    admission.assertCurrent();
    return readCachedAurotroneStateDatabase(resolvedPath, true);
  };
}

function withCachedAurotroneStateDatabase<T>(
  pathname: string,
  options: { readOnly: true } | undefined,
  operation: (database: AurotroneStateDatabase) => T,
): T | undefined {
  const database = getCachedAurotroneStateDatabase(pathname, options);
  return database && cacheAdmission.read(database, operation);
}

function getAurotroneStateDatabaseIfOpenAtPath(pathname: string): AurotroneStateDatabase | undefined {
  const cached = getCachedAurotroneStateDatabase(pathname);
  observeAurotroneDatabaseMaintenanceResource(cached?.db.isOpen ? cached.db : undefined);
  return cached?.db.isOpen ? cached : undefined;
}

function closeStaleCachedAurotroneStateDatabase(database: AurotroneStateDatabase): void {
  if (cachedDatabases.get(database.path) !== database) {
    return;
  }
  asyncResources.invalidate(database.path);
  const errors = closeAurotroneStateDatabaseHandle(database);
  notifyAurotroneStateDatabaseClosed(database);
  throwSqliteLifecycleErrors(
    errors,
    `Stale Aurotrone state database cleanup failed for ${database.path}.`,
  );
}

export function recordAurotroneStateDatabaseOpenFailure(pathname: string, error: Error): void {
  terminalOpenLatch.record(resolveDatabasePath({ path: pathname }), error);
}

export function clearAurotroneStateDatabaseOpenFailure(pathname: string): void {
  const resolvedPath = resolveDatabasePath({ path: pathname });
  terminalOpenLatch.clear(resolvedPath);
  asyncResources.invalidate(resolvedPath);
  notifyAurotroneStateDatabaseLifecycle({
    kind: "failure-cleared",
    path: resolvedPath,
    identity: asyncResources.knownIdentity(resolvedPath),
  });
}

export async function getAurotroneStateDatabaseTerminalFailureAsync(
  context: AurotroneStateWorkerContext,
  signal?: AbortSignal,
): Promise<Error | undefined> {
  context.admission.assertCurrent();
  signal?.throwIfAborted();
  return terminalOpenLatch.get(context.admission.databasePath);
}

function assertAurotroneStateDatabaseOpenAllowed(
  pathname: string,
  ownership?: "cached-read",
  access?: PreparedStateDatabaseReadAccess,
): void {
  const resolvedPath = resolveDatabasePath({ path: pathname });
  const assertAllowed =
    ownership === "cached-read" ? assertStateDatabaseReadAllowed : assertStateDatabaseAccessAllowed;
  if (ownership === "cached-read" && access) {
    access.assertReadAllowed();
  } else {
    assertAllowed(pathname);
  }
  const { identity } = asyncResources.capture(resolvedPath);
  const terminalFailure = terminalOpenLatch.get(resolvedPath);
  if (terminalFailure) {
    throw terminalFailure;
  }
  for (const database of retainedDatabaseHandles.values()) {
    if (
      borrowers.get(database.db)?.retiring &&
      (database.path === resolvedPath || databaseIdentities.get(database.db)?.key === identity.key)
    ) {
      throw new Error(`Aurotrone state database native borrower cleanup is pending: ${pathname}`);
    }
  }
}

function recordAurotroneStateDatabaseLifecycleOpenError(pathname: string, error: unknown): void {
  const resolvedPath = resolveDatabasePath({ path: pathname });
  notifyAurotroneStateDatabaseLifecycle({ kind: "open-error", path: resolvedPath, error });
}

function assertAurotroneStateDatabaseFreshOpenAllowedAtPath(
  pathname: string,
  env: NodeJS.ProcessEnv,
  onNativeCleanupFailure?: (error: AurotroneQuarantineReadCleanupError) => void,
  refreshQuarantineIdentity?: true,
): void {
  assertAurotroneStateDatabaseOpenAllowed(pathname);
  let quarantineFailure: Error | undefined;
  try {
    const options = { env, refreshIdentity: refreshQuarantineIdentity };
    quarantineFailure = readAurotroneDatabaseQuarantineFailure("state", pathname, options);
  } catch (error) {
    if (!(error instanceof AurotroneQuarantineReadCleanupError)) {
      throw error;
    }
    onNativeCleanupFailure?.(error);
  }
  if (quarantineFailure?.cause instanceof AurotroneQuarantineReadCleanupError) {
    onNativeCleanupFailure?.(quarantineFailure.cause);
  }
  if (quarantineFailure) {
    cacheAdmission.closeTerminalFailure(pathname, quarantineFailure);
    throw quarantineFailure;
  }
}

function retireAurotroneStateDatabaseHandle(
  database: StateDatabaseHandle,
  retireAdmission = true,
  options?: AurotroneStateDatabaseCloseOptions,
): void {
  assertStateDatabaseBorrowersReleased(borrowers.get(database.db), database.path);
  const borrowedOwner = borrowers.get(database.db);
  try {
    const wasCached = cachedDatabases.get(database.path)?.db === database.db;
    if (retireAdmission) {
      asyncResources.invalidate(database.path);
    }
    const errors = closeAurotroneStateDatabaseHandle(database, options);
    if (wasCached && retireAdmission) {
      try {
        notifyAurotroneStateDatabaseClosed(database);
      } catch (error) {
        errors.push(error);
      }
    }
    throwSqliteLifecycleErrors(
      errors,
      `Aurotrone state database cleanup failed for ${database.path}.`,
    );
  } catch (error) {
    if (borrowedOwner) {
      retainStateDatabaseClose(database);
    }
    throw error;
  }
  if (borrowedOwner) {
    borrowedOwner.cleanupComplete = true;
    borrowers.delete(database.db);
  }
}

function stateDatabaseHandlesAt(pathname?: string, identity?: DatabasePathIdentity) {
  return [...new Set([...retainedDatabaseHandles.values(), ...cachedDatabases.values()])].filter(
    (database) =>
      pathname === undefined ||
      database.path === pathname ||
      (identity !== undefined && databaseIdentities.get(database.db)?.key === identity.key),
  );
}

function retireAurotroneStateDatabaseHandles(
  pathname?: string,
  options?: AurotroneStateDatabaseCloseOptions,
  identity?: DatabasePathIdentity,
): boolean {
  const databases = stateDatabaseHandlesAt(pathname, identity);
  const errors: unknown[] = [];
  for (const database of databases) {
    try {
      retireAurotroneStateDatabaseHandle(database, true, options);
    } catch (error) {
      errors.push(error);
    }
  }
  throwSqliteLifecycleErrors(errors, "Aurotrone state database cleanup failed.");
  return databases.length > 0;
}

export function closeAurotroneStateDatabaseByPath(
  pathname: string,
  options?: AurotroneStateDatabaseCloseOptions,
): boolean {
  return retireAurotroneStateDatabaseHandles(
    resolveDatabasePath({ path: pathname }),
    options,
    asyncResources.identity(pathname),
  );
}

export function retireAurotroneStateDatabaseByPath(pathname: string): boolean {
  const resolvedPath = resolveDatabasePath({ path: pathname });
  const identity = asyncResources.identity(pathname);
  if (
    stateDatabaseHandlesAt(resolvedPath, identity).some(
      (database) => borrowers.get(database.db)?.references.size,
    )
  ) {
    return false;
  }
  return retireAurotroneStateDatabaseHandles(resolvedPath, undefined, identity);
}

export function closeAurotroneStateDatabase(options?: AurotroneStateDatabaseCloseOptions): void {
  retireAurotroneStateDatabaseHandles(undefined, options);
}

export const registerAurotroneStateDatabaseAsyncResource = asyncResources.register;

export function registerAurotroneStatePathAsyncResource(
  admission: Pick<AurotroneStateDatabaseReadAdmission, "identity">,
  close: () => Promise<void>,
): () => void {
  return registerAurotroneStateDatabaseAsyncResource({
    close(identity) {
      if (
        !identity ||
        identity.key === admission.identity.key ||
        identity.canonicalPath === admission.identity.canonicalPath
      ) {
        return close();
      }
      return Promise.resolve();
    },
  });
}

export const captureAurotroneStateDatabaseReadAdmission = asyncResources.capture;

export const captureAurotroneStateIntegrityAdmission = asyncResources.integrity;

export function publishAurotroneStateDatabaseWorkerAdmission(
  admission: AurotroneStateDatabaseReadAdmission,
  preparedIdentity?: DatabasePathIdentity,
  createdIdentity?: DatabasePathIdentity,
): void {
  if (preparedIdentity) {
    admission.assertCurrent();
  }
  asyncResources.publish(admission.databasePath, preparedIdentity, createdIdentity);
  admission.assertCurrent();
  observeSqliteDatabaseAdmissionLocation(admission.databasePath, admission.identity);
}

export function closeAurotroneStateDatabaseByPathAsync(
  pathname: string,
  options?: AurotroneStateDatabaseCloseOptions,
): Promise<boolean> {
  const resolvedPath = resolveDatabasePath({ path: pathname });
  return asyncResources.close(resolvedPath, async (identity) => {
    await stopAurotroneStateDatabaseMaintenance(resolvedPath, identity);
    return retireAurotroneStateDatabaseHandles(resolvedPath, options, identity);
  });
}

export function closeAurotroneStateDatabaseWorkersByPathAsync(pathname: string): Promise<boolean> {
  return asyncResources.close(resolveDatabasePath({ path: pathname }), () => false);
}

export async function closeAurotroneStateDatabaseAsync(
  options?: AurotroneStateDatabaseCloseOptions,
): Promise<void> {
  await asyncResources.close(undefined, async () => {
    await stopAurotroneStateDatabaseMaintenance();
    return retireAurotroneStateDatabaseHandles(undefined, options);
  });
}

export async function joinAurotroneStateDatabaseBorrowers(): Promise<void> {
  await Promise.all(
    stateDatabaseHandlesAt().map((database) =>
      joinStateDatabaseBorrowersReleased(borrowers.get(database.db), database.path),
    ),
  );
}

export async function releaseAurotroneStateDatabaseCustody(
  finalWrite?: () => Promise<void>,
): Promise<void> {
  await closeAurotroneStateDatabaseAsync(finalWrite ? { checkpointMode: "PASSIVE" } : undefined);
  await finalWrite?.();
  retireSqliteDatabaseDescriptorCustody();
}

export function isAurotroneStateDatabaseOpen(pathname?: string): boolean {
  if (pathname !== undefined) {
    return cachedDatabases.get(resolveDatabasePath({ path: pathname }))?.db.isOpen === true;
  }
  return Array.from(cachedDatabases.values()).some((database) => database.db.isOpen);
}

export function closeAurotroneStateDatabaseForTest(): void {
  closeAurotroneStateDatabase();
  terminalOpenLatch.clearAll();
}

export function assertPublishedAurotroneStateDatabaseLifecycle(): void {
  if (readGlobalSingleton(STATE_DATABASE_LIFECYCLE_KEY) !== stateDatabaseLifecycle) {
    throw new Error(
      "Aurotrone state database lifecycle is retired; its owners cannot serve the published lifecycle",
    );
  }
}

export const openAuroStateDatabaseCache = {
  assertAurotroneStateDatabaseFreshOpenAllowedAtPath,
  assertAurotroneStateDatabaseOpenAllowed,
  clearAurotroneStateDatabaseOpenFailure,
  closeAurotroneStateDatabase,
  closeAurotroneStateDatabaseByPath,
  retireAurotroneStateDatabaseByPath,
  closeAurotroneStateDatabaseForTest,
  closeAurotroneStateDatabaseHandle,
  closeUnpublishedAurotroneStateDatabaseHandle,
  closeStaleCachedAurotroneStateDatabase,
  evictCachedAurotroneStateDatabase,
  evictAurotroneStateDatabaseAfterCorruption,
  getCachedAurotroneStateDatabase,
  peekAurotroneStateDatabaseConnection: (pathname: string): EngineConnection | undefined =>
    cachedDatabases.get(resolveDatabasePath({ path: pathname }))?.db,
  withCachedAurotroneStateDatabase,
  getAurotroneStateDatabaseRecordedFailure: terminalOpenLatch.peek,
  getAurotroneStateDatabaseIfOpenAtPath,
  getKnownAurotroneStateDatabaseIdentity: asyncResources.knownIdentity,
  isAurotroneStateDatabaseOpen,
  isAurotroneStateDatabaseSchemaReady: (database: AurotroneStateDatabase): boolean =>
    cachedDatabases.get(database.path) === database && database.db.isOpen,
  publishAurotroneStateDatabase,
  recordAurotroneStateDatabaseOpenFailure,
  recordAurotroneStateDatabaseLifecycleOpenError,
  async reconcileFailedWorkerAdmission(
    admission: AurotroneStateDatabaseReadAdmission,
  ): Promise<void> {
    await asyncResources.retireChangedAdmission(admission);
    admission.assertCurrent();
  },
  touchStateDatabase,
};

export async function prepareAurotroneStateDatabaseRemoval(
  pathname: string,
  assertOwnerCurrent: () => void,
) {
  const databasePath = resolveDatabasePath({ path: pathname });
  const maintenance = getAurotroneDatabaseMaintenanceScope();
  if (!maintenance?.ownsSchemaMaintenance) {
    throw new Error("State removal requires the installation's maintenance owner");
  }
  maintenance.assertAdmission();
  const releaseAdmission = asyncResources.holdExclusion(databasePath);
  try {
    await closeAurotroneStateDatabaseByPathAsync(databasePath);
    maintenance.assertOwnerCurrent();
    retainSqliteDatabaseRemovalExclusion(databasePath, maintenance);
    maintenance.assertOwnerCurrent();
  } catch (error) {
    releaseAdmission();
    throw error;
  }
  let active = true;
  return {
    assertCurrent() {
      if (!active) {
        throw new Error("State removal admission has been released");
      }
      assertOwnerCurrent();
    },
    release() {
      if (active) {
        active = false;
        releaseAdmission();
      }
    },
  };
}
