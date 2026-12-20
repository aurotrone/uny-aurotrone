import { AsyncLocalStorage } from "node:async_hooks";
import { lstatSync } from "node:fs";
import { isMainThread } from "node:worker_threads";
import { isPromiseLike } from "@aurotrone/normalization-core/promise-like";
import { withEngineStoreAdmission } from "../infra/database-engine/admission-scope.js";
import { hasErrnoCode } from "../infra/errno.js";
import { SqliteCoordinatorError } from "../infra/sqlite-lifecycle-errors.js";
import { hasVerifiedLiveSqliteOwner } from "../infra/sqlite-live-owner.js";
import { retainSnapshotWork } from "../infra/sqlite-readonly-location-cleanup.js";
import {
  prepareSqliteReadOnlyLocation,
  prepareSqliteReadOnlyLocationSync,
} from "../infra/sqlite-snapshot-source.js";
import { isUpdateRehearsalPrivateDatabase } from "../infra/update-rehearsal-paths.js";
import { runPluginSharedStateWork } from "../plugins/plugin-shared-state-admission.js";
import { getAsyncWorkSignal } from "../shared/async-work-scope.js";
import { resolveGlobalSingleton } from "../shared/global-singleton.js";
import {
  artifactPreservingReads,
  isLiveStateRead,
  isArtifactPreservingStateRead,
  withArtifactPreservingStateReads,
} from "./artifact-preserving-state-reads.js";
import {
  captureAurotroneStateDatabaseReadAdmission,
  openAuroStateDatabaseCache,
} from "./aurotrone-state-db-cache.js";
import { readAdmittedStateContentVersion } from "./aurotrone-state-db-content-version.js";
import type {
  AurotroneStateDatabaseOptions,
  AurotroneStateSchemaReadAdmission,
} from "./aurotrone-state-db-contract.js";
import { assertStateFileSnapshotAllowed, isStatePostgres } from "./aurotrone-state-db-engine.js";
import {
  assertStateReadSchema,
  openAurotroneStateReadOnlyLocation,
  withAurotroneStateReadOnlyLocation,
} from "./aurotrone-state-db-read-connection.js";
import {
  withCachedAurotroneStateDatabaseReadOnly,
  withMaintenanceAurotroneStateDatabaseReadOnly,
  type ReusedAurotroneStateReadOnlyDatabase,
} from "./aurotrone-state-db-readonly-reuse.js";
import { isExistingAurotroneStateSchema } from "./aurotrone-state-db-schema-policy.js";
import { existingPathOrUndefined, resolveDatabasePath } from "./aurotrone-state-db.paths.js";
import {
  getAurotroneDatabaseMaintenanceScope,
  hasAdmittedMaintenanceLiveAuthorityReads,
} from "./aurotrone-state-maintenance-context.js";
import { postgresStateReadSnapshot } from "./aurotrone-state-postgres-snapshot-context.js";
import {
  isStateReadReply,
  startAurotroneStateReadOperation,
  type AurotroneStateReadCompletion,
  type StateReadReply,
} from "./aurotrone-state-read-operation.js";
import {
  assertRetainedReadScopeAdmission,
  bindRetainedReadScope,
  createRetainedReadScope,
  readRetainedStateSnapshot,
  runRetainedReadScope,
  runSynchronousReadScope,
} from "./aurotrone-state-read-scope.js";
import { prepareAurotroneStateReadSnapshotSource } from "./aurotrone-state-read-snapshot-source.js";
import type {
  AurotroneStateReadReceipt,
  AurotroneStateReadOptions,
  AurotroneStateReadCommand,
  AurotroneStateReadOnlyDatabase,
  StateReadScopeOptions,
  RetainedReadScope,
  AurotroneStateReadSnapshotScope,
} from "./aurotrone-state-read.types.js";
import { captureAurotroneStateReadWorkerContext } from "./aurotrone-state-worker-context.js";

export { isArtifactPreservingStateRead, withArtifactPreservingStateReads };

const REUSE_IMAGE = { reuse: true } as const;
const disposableStateReads = resolveGlobalSingleton(
  Symbol.for("aurotrone.disposableStateReads"),
  () => new AsyncLocalStorage<RetainedReadScope[]>(),
);

const stateSnapshotReads = resolveGlobalSingleton(
  Symbol.for("aurotrone.stateSnapshotReads"),
  () => new AsyncLocalStorage<AurotroneStateReadSnapshotScope>(),
);

function exitStateReadSnapshot<T>(operation: () => T): T {
  return stateSnapshotReads.exit(() => postgresStateReadSnapshot.exit(operation));
}

function resolveStateReadCallerSignal(): AbortSignal | undefined {
  const signal = getAsyncWorkSignal();
  const snapshot = stateSnapshotReads.getStore();
  return snapshot && signal === snapshot.work.signal ? snapshot.callerSignal : signal;
}

export function hasActiveAurotroneStateDatabaseReadSnapshot(
  options: AurotroneStateDatabaseOptions = {},
): boolean {
  const current = stateSnapshotReads.getStore();
  return current?.active === true && current.path === resolveAurotroneStateReadPath(options);
}

export function getActiveAurotroneStateDatabaseReadSnapshot(
  options: AurotroneStateDatabaseOptions = {},
): Readonly<{ location: string }> | undefined {
  const current = stateSnapshotReads.getStore();
  return current?.path === resolveAurotroneStateReadPath(options) ? current.readSource() : undefined;
}

export async function getActiveAurotroneStateDatabaseReadSnapshotAsync(
  options: AurotroneStateDatabaseOptions = {},
): Promise<Readonly<{ location: string }> | undefined> {
  const current = stateSnapshotReads.getStore();
  if (current?.path !== resolveAurotroneStateReadPath(options)) {
    return undefined;
  }
  return current.work.track(async () => {
    await current.prepareSource?.();
    resolveStateReadCallerSignal()?.throwIfAborted();
    return getActiveAurotroneStateDatabaseReadSnapshot(options);
  });
}

export async function forkActiveAurotroneStateDatabaseReadSnapshot(
  options: AurotroneStateDatabaseOptions = {},
) {
  const pathname = resolveAurotroneStateReadPath(options);
  const current = stateSnapshotReads.getStore();
  if (current?.path !== pathname) {
    return undefined;
  }
  assertRetainedReadScopeAdmission(pathname, [current]);
  const signal = resolveStateReadCallerSignal();
  signal?.throwIfAborted();
  return current.work.track(() => current.forkSource(signal));
}

export async function withAurotroneStateDatabaseReadSnapshot<T>(
  operation: () => Promise<T>,
  options: StateReadScopeOptions = {},
): Promise<T> {
  const inheritedSignal = resolveStateReadCallerSignal();
  const callerSignal =
    options.signal && inheritedSignal
      ? AbortSignal.any([options.signal, inheritedSignal])
      : (options.signal ?? inheritedSignal);
  callerSignal?.throwIfAborted();
  const postgres = isStatePostgres();
  const pathname = resolveAurotroneStateReadPath(options);
  const current = stateSnapshotReads.getStore();
  if (current?.active && current.path === pathname) {
    return await operation();
  }
  const maintenance = getAurotroneDatabaseMaintenanceScope();
  const live =
    isLiveStateRead() ||
    Boolean(maintenance && hasAdmittedMaintenanceLiveAuthorityReads(maintenance, pathname)) ||
    (options.preferLiveOwner === true &&
      !postgres &&
      hasVerifiedLiveSqliteOwner(pathname, { unknownOwner: "return-false" }));
  const lazy = options.lazy === true && !postgres && !live;
  if (!lazy && !existingPathOrUndefined(pathname)) {
    return await operation();
  }
  const env = options.env ?? process.env;
  const controller = new AbortController();
  let closeSnapshotWork: ((reason: unknown) => void) | undefined;
  const run = async () => {
    const source = await prepareAurotroneStateReadSnapshotSource({
      pathname,
      env,
      postgres,
      lazy,
      controller,
      callerSignal,
      admissionTimeoutMs: options.admissionTimeoutMs,
      allowStartupRollbackRecovery: options.allowStartupRollbackRecovery === true,
      live,
    });
    let readSucceeded = false;
    const snapshot = Object.assign(
      createRetainedReadScope(pathname, source.identity, () => source.cleanup(readSucceeded)),
      {
        readSource: source.readSource,
        prepareSource: source.prepareSource,
        forkSource: source.forkSource,
        recoverRollbackJournal: source.recoverRollbackJournal,
        env,
        callerSignal,
      },
    );
    const bind = () => stateSnapshotReads.run(snapshot, () => bindRetainedReadScope(snapshot));
    const lifecycle = source.postgresSnapshot
      ? postgresStateReadSnapshot.run({ path: pathname, snapshot: source.postgresSnapshot }, bind)
      : bind();
    closeSnapshotWork = lifecycle.abort;
    const closeFromCaller = () => lifecycle.abort(callerSignal?.reason);
    callerSignal?.addEventListener("abort", closeFromCaller, { once: true });
    if (callerSignal?.aborted) {
      closeFromCaller();
    }
    try {
      return await lifecycle.run(async () => {
        controller.signal.throwIfAborted();
        source.assertCurrent();
        const result = await operation();
        readSucceeded = true;
        return result;
      });
    } finally {
      callerSignal?.removeEventListener("abort", closeFromCaller);
    }
  };
  return await retainSnapshotWork(run(), () => {
    controller.abort(new Error("Shared-state snapshot admission closed"));
    closeSnapshotWork?.(controller.signal.reason);
  });
}

export function recoverAurotroneStateRollbackJournalForStartup(
  options: AurotroneStateDatabaseOptions = {},
): void {
  const pathname = resolveAurotroneStateReadPath(options);
  const current = stateSnapshotReads.getStore();
  if (current?.path === pathname) {
    assertRetainedReadScopeAdmission(pathname, [current]);
    current.recoverRollbackJournal();
  }
}

export async function withDisposableAurotroneStateReads<T>(
  pathname: string,
  operation: () => Promise<T>,
): Promise<T> {
  const resolvedPath = resolveAurotroneStateReadPath({ path: pathname });
  const scope = createRetainedReadScope(
    resolvedPath,
    captureAurotroneStateDatabaseReadAdmission(resolvedPath).identity,
  );
  return await runRetainedReadScope(scope, () =>
    disposableStateReads.run([...(disposableStateReads.getStore() ?? []), scope], operation),
  );
}

function requiresArtifactPreservingSnapshot(pathname: string): boolean {
  if (isStatePostgres() || isLiveStateRead()) {
    return false;
  }
  const maintenance = getAurotroneDatabaseMaintenanceScope();
  if (maintenance && hasAdmittedMaintenanceLiveAuthorityReads(maintenance, pathname)) {
    return false;
  }
  const required =
    isArtifactPreservingStateRead("shared", pathname) &&
    !isUpdateRehearsalPrivateDatabase(pathname, process.env) &&
    !disposableStateReads.getStore()?.some((scope) => scope.active && scope.path === pathname) &&
    !hasVerifiedLiveSqliteOwner(pathname, { unknownOwner: "return-false" });
  if (required) {
    assertStateFileSnapshotAllowed();
  }
  return required;
}

type ScopedRead = ReturnType<typeof openAurotroneStateReadOnlyLocation>;
const synchronousReadSnapshots = resolveGlobalSingleton(
  Symbol.for("aurotrone.synchronousStateReadSnapshots"),
  (): { current: Map<string, ScopedRead> | undefined; currentAuthorityPath?: string } => ({
    current: undefined,
  }),
);

export function withSynchronousArtifactPreservingStateSnapshot<T>(
  operation: () => T,
  options?: { current?: AurotroneStateDatabaseOptions },
): T {
  if (options?.current) {
    const pathname = resolveAurotroneStateReadPath(options.current);
    const inherited = synchronousReadSnapshots.current;
    const inheritedAuthority = synchronousReadSnapshots.currentAuthorityPath;
    if (inherited && inheritedAuthority === pathname) {
      return operation();
    }
    return exitStateReadSnapshot(() => {
      synchronousReadSnapshots.current = undefined;
      synchronousReadSnapshots.currentAuthorityPath = pathname;
      try {
        return withArtifactPreservingStateReads(() =>
          withSynchronousArtifactPreservingStateSnapshot(operation),
        );
      } finally {
        synchronousReadSnapshots.current = inherited;
        synchronousReadSnapshots.currentAuthorityPath = inheritedAuthority;
      }
    });
  }
  if (!isArtifactPreservingStateRead() || synchronousReadSnapshots.current) {
    return operation();
  }
  const readers = new Map<string, ScopedRead>();
  synchronousReadSnapshots.current = readers;
  return runSynchronousReadScope(
    {
      readers,
      leave: () => {
        synchronousReadSnapshots.current = undefined;
      },
    },
    operation,
  );
}

export function resolveAurotroneStateReadPath(options: AurotroneStateDatabaseOptions): string {
  const pathname = resolveDatabasePath(options);
  assertAurotroneStateReadPathCurrent(pathname);
  return pathname;
}

export function assertAurotroneStateReadPathCurrent(pathname: string): void {
  const snapshot = stateSnapshotReads.getStore();
  const disposable = disposableStateReads.getStore();
  if (snapshot || disposable?.length) {
    assertRetainedReadScopeAdmission(pathname, [snapshot, ...(disposable ?? [])]);
  }
  isExistingAurotroneStateSchema(pathname);
}

function withAurotroneStateDatabaseReadOnlyIfOpen<T>(
  operation: (database: AurotroneStateReadOnlyDatabase) => T,
  pathname: string,
  currentAuthority = false,
): ReusedAurotroneStateReadOnlyDatabase<T> {
  const snapshot = stateSnapshotReads.getStore();
  if (snapshot?.active && snapshot.path === pathname) {
    openAuroStateDatabaseCache.assertAurotroneStateDatabaseFreshOpenAllowedAtPath(
      pathname,
      snapshot.env,
    );
    const source = snapshot.readSource();
    if (source) {
      return { reused: true, value: readRetainedStateSnapshot(snapshot, source, operation) };
    }
  }
  if (
    (isArtifactPreservingStateRead("agent", pathname) &&
      (requiresArtifactPreservingSnapshot(pathname) ||
        isUpdateRehearsalPrivateDatabase(pathname, process.env))) ||
    (isStatePostgres() && !currentAuthority)
  ) {
    return { reused: false };
  }
  return withCachedAurotroneStateDatabaseReadOnly(
    operation,
    pathname,
    currentAuthority || synchronousReadSnapshots.currentAuthorityPath === pathname,
  );
}

function withFreshAurotroneStateDatabaseReadOnly<T>(
  operation: (database: AurotroneStateReadOnlyDatabase) => T,
  options: AurotroneStateDatabaseOptions,
  pathname: string,
): T {
  const env = options.env ?? process.env;
  openAuroStateDatabaseCache.assertAurotroneStateDatabaseFreshOpenAllowedAtPath(pathname, env);
  if (synchronousReadSnapshots.currentAuthorityPath === pathname) {
    const maintained = withMaintenanceAurotroneStateDatabaseReadOnly(operation, pathname);
    if (maintained.reused) {
      return maintained.value;
    }
  }
  const readers = synchronousReadSnapshots.current;
  if (readers && requiresArtifactPreservingSnapshot(pathname)) {
    let opened = readers.get(pathname);
    if (!opened) {
      opened = openAurotroneStateReadOnlyLocation(
        pathname,
        prepareSqliteReadOnlyLocationSync(pathname, undefined, REUSE_IMAGE),
      );
      readers.set(pathname, opened);
    }
    assertStateReadSchema(opened.database.db, pathname);
    const result = operation(opened.database);
    if (isPromiseLike(result)) {
      throw new SqliteCoordinatorError("SQLite metadata snapshot read must remain synchronous");
    }
    return result;
  }
  const prepared = requiresArtifactPreservingSnapshot(pathname)
    ? prepareSqliteReadOnlyLocationSync(pathname, undefined, REUSE_IMAGE)
    : undefined;
  return withAurotroneStateReadOnlyLocation(
    operation,
    pathname,
    prepared ?? pathname,
    undefined,
    undefined,
    undefined,
    !isMainThread && !getAurotroneDatabaseMaintenanceScope(),
  );
}

export function withAurotroneStateDatabaseReadOnly<T>(
  operation: (database: AurotroneStateReadOnlyDatabase) => T,
  options: AurotroneStateDatabaseOptions = {},
): T {
  const pathname = resolveAurotroneStateReadPath(options);
  if (synchronousReadSnapshots.current?.has(pathname)) {
    return withFreshAurotroneStateDatabaseReadOnly(operation, options, pathname);
  }
  const reused = withAurotroneStateDatabaseReadOnlyIfOpen(operation, pathname);
  if (reused.reused) {
    return reused.value;
  }
  return withFreshAurotroneStateDatabaseReadOnly(operation, options, pathname);
}

export function isAurotroneStateDatabaseDefinitelyAbsent(
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  try {
    const pathname = resolveAurotroneStateReadPath({ env });
    const snapshot = stateSnapshotReads.getStore();
    if (
      synchronousReadSnapshots.current?.has(pathname) ||
      (snapshot?.active && snapshot.path === pathname && snapshot.readSource()) ||
      openAuroStateDatabaseCache.getCachedAurotroneStateDatabase(pathname)?.db.isOpen
    ) {
      return false;
    }
    try {
      lstatSync(pathname);
      return false;
    } catch (error) {
      return hasErrnoCode(error, "ENOENT");
    }
  } catch {
    return false;
  }
}

export function withExistingAurotroneStateDatabaseReadOnly<T>(
  operation: (database: AurotroneStateReadOnlyDatabase) => T,
  options: AurotroneStateDatabaseOptions = {},
): T | undefined {
  const pathname = resolveAurotroneStateReadPath(options);
  if (synchronousReadSnapshots.current?.has(pathname)) {
    return withFreshAurotroneStateDatabaseReadOnly(operation, options, pathname);
  }
  const reused = withAurotroneStateDatabaseReadOnlyIfOpen(operation, pathname);
  if (reused.reused) {
    return reused.value;
  }
  const existingPath = existingPathOrUndefined(pathname);
  return existingPath === undefined
    ? undefined
    : withFreshAurotroneStateDatabaseReadOnly(operation, options, existingPath);
}

export function executeExistingAurotroneStateRead<Command extends AurotroneStateReadCommand>(
  options: AurotroneStateDatabaseOptions,
  command: Command,
  readOptions: AurotroneStateReadOptions = {},
): Promise<StateReadReply<Command["type"]> | undefined> {
  const type = command.type;
  const { context, current, live, mapError } = readOptions;
  const receipt: AurotroneStateReadReceipt = { phase: "before-read" };
  let completion: AurotroneStateReadCompletion;
  try {
    context?.admission.assertCurrent();
    const execute = () => startRetainedAurotroneStateRead(options, command, receipt, readOptions);
    const read = live
      ? () => artifactPreservingReads.run(false, () => exitStateReadSnapshot(execute))
      : current
        ? () => exitStateReadSnapshot(execute)
        : execute;
    completion = runPluginSharedStateWork(() =>
      context?.runInCapturedSchemaScope ? context.runInCapturedSchemaScope(read) : read(),
    );
  } catch (error) {
    throw mapError ? mapError(error, receipt.phase) : error;
  }
  return completion.then((reply) => {
    if (!reply || isStateReadReply(reply, type)) {
      return reply;
    }
    throw new Error(`Unexpected shared-state read reply for ${type}`);
  });
}

function startRetainedAurotroneStateRead(
  options: AurotroneStateDatabaseOptions,
  command: AurotroneStateReadCommand,
  receipt: AurotroneStateReadReceipt,
  {
    context: capturedContext,
    signal,
    current,
    live,
    mapError,
    preferIndependentWarmRead,
    snapshotPreparation,
    onChunk,
    onChunkAsync,
  }: AurotroneStateReadOptions,
): AurotroneStateReadCompletion {
  const currentRead = current || live;
  const pathname = resolveAurotroneStateReadPath(options);
  const inherited = stateSnapshotReads.getStore();
  const snapshot = inherited?.active && inherited.path === pathname ? inherited : undefined;
  const scopes: RetainedReadScope[] = [
    ...(snapshot ? [snapshot] : []),
    ...(disposableStateReads.getStore() ?? []).filter(
      (scope) => scope.active && scope.path === pathname,
    ),
  ];
  const env = snapshot?.env ?? options.env;
  const context = capturedContext ?? captureAurotroneStateReadWorkerContext({ path: pathname, env });
  if (capturedContext) {
    if (context.admission.databasePath !== pathname) {
      throw new Error("Shared-state read context does not match its selected source");
    }
    context.maintenanceScope?.assertAdmission();
    context.admission.assertCurrent();
  }
  const preserveArtifacts = requiresArtifactPreservingSnapshot(pathname);
  const controller = new AbortController();
  const callerSignal =
    signal ??
    (isArtifactPreservingStateRead() ? resolveStateReadCallerSignal() : snapshot?.callerSignal);
  const readSignal = callerSignal
    ? AbortSignal.any([callerSignal, controller.signal])
    : controller.signal;
  const run = () => {
    const inheritedSource = currentRead
      ? undefined
      : synchronousReadSnapshots.current?.get(pathname)?.snapshotSource?.retain();
    const start = () =>
      startAurotroneStateReadOperation(command, {
        pathname,
        snapshot: inheritedSource ?? snapshot?.readSource(),
        scopes,
        context,
        preserveArtifacts,
        preferIndependentWarmRead,
        snapshotPreparation,
        onChunk,
        onChunkAsync,
        controller,
        signal: readSignal,
        callerSignal,
        receipt,
        mapError,
      });
    if (snapshot?.prepareSource && !inheritedSource) {
      readSignal.throwIfAborted();
      return snapshot.prepareSource().then(
        () => {
          if (readSignal.aborted) {
            throw mapError ? mapError(readSignal.reason, receipt.phase) : readSignal.reason;
          }
          return start();
        },
        (error: unknown) => {
          throw mapError ? mapError(error, receipt.phase) : error;
        },
      );
    }
    return start();
  };
  const tracked = scopes.reduceRight<() => AurotroneStateReadCompletion>(
    (operation, scope) => () =>
      scope.work.run(() => {
        const completion = operation();
        void scope.work.track(() => completion).catch(() => undefined);
        return completion;
      }),
    run,
  );
  const maintenance = context.maintenanceScope;
  let completion: AurotroneStateReadCompletion | undefined;
  if (maintenance) {
    void maintenance.run(() => {
      const accepted = tracked();
      completion = accepted;
      return accepted;
    });
  } else {
    completion = tracked();
  }
  if (!completion) {
    throw new Error("Shared-state read maintenance scope did not start its operation");
  }
  void retainSnapshotWork(completion, () =>
    controller.abort(new Error("Shared-state read admission closed")),
  );
  return completion;
}

export function withExistingAurotroneStateDatabaseArtifactPreservingReadOnly<T>(
  operation: (database: AurotroneStateReadOnlyDatabase) => T,
  options: AurotroneStateDatabaseOptions = {},
  openStateSchemaReadAdmission?: AurotroneStateSchemaReadAdmission,
): T | undefined {
  if (openStateSchemaReadAdmission) {
    return withExistingAurotroneStateDatabaseCurrentReadOnly(
      operation,
      options,
      openStateSchemaReadAdmission,
    );
  }
  return withArtifactPreservingStateReads(() =>
    withExistingAurotroneStateDatabaseReadOnly(operation, options),
  );
}

export function withExistingAurotroneStateDatabaseCurrentReadOnly<T>(
  operation: (database: AurotroneStateReadOnlyDatabase) => T,
  options: AurotroneStateDatabaseOptions & {
    allowNativeRead?: true;
  } = {},
  openStateSchemaReadAdmission?: AurotroneStateSchemaReadAdmission,
): T | undefined {
  const pathname = resolveAurotroneStateReadPath(options);
  return exitStateReadSnapshot(() => {
    if (!openStateSchemaReadAdmission) {
      const reused = withAurotroneStateDatabaseReadOnlyIfOpen(operation, pathname, true);
      if (reused.reused) {
        return reused.value;
      }
    }
    if (existingPathOrUndefined(pathname) === undefined) {
      return undefined;
    }
    openAuroStateDatabaseCache.assertAurotroneStateDatabaseFreshOpenAllowedAtPath(
      pathname,
      options.env ?? process.env,
    );
    const directRead =
      (isStatePostgres() || options.allowNativeRead || isLiveStateRead()) &&
      (!isArtifactPreservingStateRead() || isLiveStateRead()) &&
      (!openStateSchemaReadAdmission || options.allowNativeRead === true);
    if (!directRead) {
      assertStateFileSnapshotAllowed();
    }
    return withAurotroneStateReadOnlyLocation(
      operation,
      pathname,
      directRead ? pathname : prepareSqliteReadOnlyLocationSync(pathname, undefined, REUSE_IMAGE),
      openStateSchemaReadAdmission,
    );
  });
}

export function withExistingAurotroneStateDatabaseArtifactPreservingReadOnlyAsync<T>(
  operation: (database: AurotroneStateReadOnlyDatabase) => T,
  options: AurotroneStateDatabaseOptions = {},
): Promise<T | undefined> {
  return withArtifactPreservingStateReads(async () => {
    const pathname = resolveAurotroneStateReadPath(options);
    const snapshot = stateSnapshotReads.getStore();
    if (snapshot?.path === pathname && snapshot.prepareSource && !isStatePostgres()) {
      return snapshot.work.track(async () => {
        await snapshot.prepareSource!();
        resolveStateReadCallerSignal()?.throwIfAborted();
        const reused = withEngineStoreAdmission(() =>
          withAurotroneStateDatabaseReadOnlyIfOpen(operation, pathname),
        );
        return reused.reused ? reused.value : undefined;
      });
    }
    const reused = withEngineStoreAdmission(() =>
      withAurotroneStateDatabaseReadOnlyIfOpen(operation, pathname),
    );
    if (reused.reused) {
      return reused.value;
    }
    if (existingPathOrUndefined(pathname) === undefined) {
      return undefined;
    }
    const env = options.env ?? process.env;
    openAuroStateDatabaseCache.assertAurotroneStateDatabaseFreshOpenAllowedAtPath(pathname, env);
    if (!requiresArtifactPreservingSnapshot(pathname)) {
      return withEngineStoreAdmission(() =>
        withAurotroneStateReadOnlyLocation(operation, pathname, pathname),
      );
    }
    const prepared = await prepareSqliteReadOnlyLocation(pathname, {
      preserveSourceArtifacts: true,
      reuse: true,
    });
    try {
      openAuroStateDatabaseCache.assertAurotroneStateDatabaseFreshOpenAllowedAtPath(pathname, env);
    } catch (error) {
      prepared.cleanup();
      throw error;
    }
    return withEngineStoreAdmission(() =>
      withAurotroneStateReadOnlyLocation(operation, pathname, prepared),
    );
  });
}

export function readCurrentAurotroneStateDatabaseContentVersion(
  options: AurotroneStateDatabaseOptions = {},
): string | undefined {
  const pathname = resolveAurotroneStateReadPath(options);
  const env = options.env ?? process.env;
  return exitStateReadSnapshot(() => readAdmittedStateContentVersion(pathname, env));
}

export function withCurrentAurotroneStateReadScope<T>(
  options: AurotroneStateDatabaseOptions,
  operation: (pathname: string) => T,
): T {
  const pathname = resolveAurotroneStateReadPath(options);
  return exitStateReadSnapshot(() => operation(pathname));
}
