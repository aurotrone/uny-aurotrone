import path from "node:path";
import { isMainThread } from "node:worker_threads";
import { cloneEnvWithPlatformSemantics } from "../config/config-env-vars.js";
import { resolveStateDir } from "../config/state-dir.js";
import { racePromiseWithAbortSignal } from "../infra/abort-signal.js";
import { isPostgresSqlConnection } from "../infra/sql-connection.js";
import { runWithSqliteBusyTimeout } from "../infra/sqlite-busy-timeout.js";
import { runSqliteIntegrityOperationInWorker } from "../infra/sqlite-integrity-operation.js";
import {
  assertSqliteIntegrityInWorker,
  runSqliteIntegrityCheckInWorkerSync,
} from "../infra/sqlite-integrity-worker.js";
import {
  runSqliteIntegrityCheckSync,
  runSqliteIntegrityOperationSync,
  type SqliteIntegrityCheck,
  type SqliteIntegrityOperation,
} from "../infra/sqlite-integrity.js";
import { withSqlitePostCommitPublications } from "../infra/sqlite-post-commit.js";
import {
  runSqliteImmediateTransactionSync,
  runSqliteSingleStatementSync,
  type SqliteTransactionOptions,
} from "../infra/sqlite-transaction.js";
import { registerDeferredSqliteWalWriteAdmission } from "../infra/sqlite-wal-write-admission.js";
import { requestSqliteWorkerOperationAdmission } from "../infra/sqlite-worker-operation-admission.js";
import { normalizeAgentId } from "../routing/session-key.js";
import { createDeferredCore } from "../shared/deferred.js";
import {
  assertAgentCreationClaimAccess,
  assertAgentCreationClaimCurrent,
} from "./agent-creation-claim.js";
import { assertAgentDatabaseAdmitted } from "./agent-database-admission.js";
import {
  assertAgentDeletionDatabaseCleanupAccess,
  getAgentDeletionDatabaseCleanup,
} from "./agent-deletion-cleanup.js";
import { isArtifactPreservingStateRead } from "./artifact-preserving-state-reads.js";
import { retainAgentDatabase } from "./aurotrone-agent-db-borrower.js";
import type {
  AurotroneAgentDatabase,
  AurotroneAgentDatabaseOptions,
  AurotroneAgentDatabaseRegistrationObserver,
  AurotroneAgentDatabaseRepairAdmission,
} from "./aurotrone-agent-db-contract.js";
import { assertAurotroneAgentDatabaseIdentity } from "./aurotrone-agent-db-identity.js";
import type { prepareAurotroneAgentDatabaseWorkerLease } from "./aurotrone-agent-db-lease.js";
import {
  agentDatabaseLifecycle as cache,
  type PendingAgentDatabaseOpen,
} from "./aurotrone-agent-db-lifecycle.js";
import { assertAgentDatabaseResourceAdmission } from "./aurotrone-agent-db-resources.js";
import { revalidateAgentDatabaseTerminalOpenAsync } from "./aurotrone-agent-db-terminal.js";
import {
  getAurotroneAgentDatabaseValidationForTransfer,
  type AurotroneAgentDatabaseValidation,
} from "./aurotrone-agent-db-validation-cache.js";
import { withWorkerAdmission } from "./aurotrone-agent-db-worker-admission.js";
import {
  INCOGNITO_AGENT_SQLITE_BASENAME,
  resolveAurotroneAgentSqlitePath,
} from "./aurotrone-agent-db.paths.js";
import type {
  AgentDatabaseRequestExecutionSource,
  AurotroneAgentDatabaseAdmissionExecution,
} from "./aurotrone-agent-execution-admission-contract.js";
import {
  getAurotroneDatabaseMaintenanceScope,
  observeAurotroneDatabaseMaintenanceResource,
} from "./aurotrone-state-db-async-lifecycle.js";
import { AUROTRONE_SQLITE_BUSY_TIMEOUT_MS } from "./aurotrone-state-db-contract.js";

export type AurotroneAgentDatabaseWriteAdmission = <T>(
  run: (
    assertCurrent: () => void,
    validation?: AurotroneAgentDatabaseValidation,
    integrityRevoked?: boolean,
  ) => T | Promise<T>,
) => Promise<T>;

function assertAgentDatabaseOpenAuthority(
  operation: SqliteIntegrityOperation<AurotroneAgentDatabase>,
  assertCurrent?: () => void,
): void {
  try {
    assertCurrent?.();
  } catch (error) {
    const refusal = new Error("Agent database open authority was refused", { cause: error });
    try {
      operation.throw(refusal);
    } catch (cleanupError) {
      if (cleanupError !== refusal) {
        throw new AggregateError(
          [error, cleanupError],
          `Agent database authority and cleanup failed: ${cleanupError instanceof Error ? cleanupError.message : String(cleanupError)}`,
          {
            cause: cleanupError,
          },
        );
      }
    }
    throw error;
  }
}

function assertAgentDatabaseOperationCurrent(
  database: AurotroneAgentDatabase,
  options: AurotroneAgentDatabaseOptions,
  pending: PendingAgentDatabaseOpen,
  assertCurrent?: () => void,
): void {
  pending.controller.signal.throwIfAborted();
  assertAgentDatabaseAdmitted(database.agentId, { env: options.env });
  if (cache.databases.get(pending.path) !== database || !database.db.isOpen) {
    throw new Error(`Agent database closed before its admitted operation: ${pending.path}`);
  }
  assertAgentDeletionDatabaseCleanupAccess(database, options);
  assertAgentCreationClaimAccess(database, options);
  assertCurrent?.();
}

function assertAgentDatabaseWriteAllowed(pathname: string): void {
  if (path.basename(pathname) === INCOGNITO_AGENT_SQLITE_BASENAME) {
    throw new Error("Incognito sessions use the memory session actor, not a SQLite database.");
  }
  if (isArtifactPreservingStateRead("agent", pathname)) {
    throw new Error("Programming error: writable agent database open during read-only inspection.");
  }
}

export function createAurotroneAgentDatabaseAdmissionOwner(
  openSteps: (
    options: AurotroneAgentDatabaseOptions,
    pending?: PendingAgentDatabaseOpen,
    preparedLease?: ReturnType<typeof prepareAurotroneAgentDatabaseWorkerLease>,
    registrationObserver?: AurotroneAgentDatabaseRegistrationObserver,
    repairAdmission?: AurotroneAgentDatabaseRepairAdmission,
  ) => SqliteIntegrityOperation<AurotroneAgentDatabase>,
) {
  function openAurotroneAgentDatabase(
    options: AurotroneAgentDatabaseOptions,
    preparedLease?: ReturnType<typeof prepareAurotroneAgentDatabaseWorkerLease>,
    registrationObserver?: AurotroneAgentDatabaseRegistrationObserver,
  ): AurotroneAgentDatabase {
    return openAgentDatabase(options, preparedLease, registrationObserver);
  }

  function openAgentDatabase(
    options: AurotroneAgentDatabaseOptions,
    preparedLease?: ReturnType<typeof prepareAurotroneAgentDatabaseWorkerLease>,
    registrationObserver?: AurotroneAgentDatabaseRegistrationObserver,
    repairAdmission?: AurotroneAgentDatabaseRepairAdmission,
  ): AurotroneAgentDatabase {
    assertAgentDatabaseWriteAllowed(resolveAurotroneAgentSqlitePath(options));
    const run = () => {
      const steps = openSteps(
        options,
        undefined,
        preparedLease,
        registrationObserver,
        repairAdmission,
      );
      const assertCurrent = () => {
        repairAdmission?.assertCurrent?.();
        if (preparedLease && !isMainThread) {
          requestSqliteWorkerOperationAdmission({
            stage: "prepare",
            facts: { kind: "agent-open-resume", lease: preparedLease.receipt },
          });
        }
      };
      return runSqliteIntegrityOperationSync(
        steps,
        () => assertAgentDatabaseOpenAuthority(steps, assertCurrent),
        isMainThread ? runSqliteIntegrityCheckInWorkerSync : undefined,
      );
    };
    const scope = getAurotroneDatabaseMaintenanceScope();
    return scope ? scope.run(run) : run();
  }

  async function openAurotroneAgentDatabaseInWorker(
    options: AurotroneAgentDatabaseOptions,
    preparedLease: ReturnType<typeof prepareAurotroneAgentDatabaseWorkerLease>,
    registrationObserver: AurotroneAgentDatabaseRegistrationObserver,
    signal: AbortSignal,
  ): Promise<AurotroneAgentDatabase> {
    assertAgentDatabaseWriteAllowed(resolveAurotroneAgentSqlitePath(options));
    const steps = openSteps(options, undefined, preparedLease, registrationObserver);
    const assertCurrent = () =>
      assertAgentDatabaseOpenAuthority(steps, () => {
        signal.throwIfAborted();
        requestSqliteWorkerOperationAdmission({
          stage: "prepare",
          facts: { kind: "agent-open-resume", lease: preparedLease.receipt },
        });
      });
    const database = await runSqliteIntegrityOperationInWorker(steps, {
      busyTimeoutMs: AUROTRONE_SQLITE_BUSY_TIMEOUT_MS,
      signal,
      beforeResume: assertCurrent,
    });
    if (!database) {
      throw new Error("Agent database opening ended without its native owner");
    }
    return database;
  }

  function runAurotroneAgentWriteTransaction<T>(
    operation: (database: AurotroneAgentDatabase) => T,
    options: AurotroneAgentDatabaseOptions,
    transactionOptions: Pick<
      SqliteTransactionOptions,
      "busyTimeoutMs" | "operationLabel" | "slowTransactionHoldMs" | "diagnosticContext"
    > & {
      repairAdmission?: AurotroneAgentDatabaseRepairAdmission;
      singleStatement?: boolean;
    } = {},
  ): T {
    const { repairAdmission, singleStatement, ...writeOptions } = transactionOptions;
    const database = openAgentDatabase(options, undefined, undefined, repairAdmission);
    const deletionCommit = getAgentDeletionDatabaseCleanup(options)?.withCommit;
    const withCommit = repairAdmission
      ? (commit: () => void) => {
          repairAdmission.assertCurrent?.();
          if (repairAdmission.expectedIdentity) {
            assertAurotroneAgentDatabaseIdentity(database, repairAdmission.expectedIdentity);
          }
          if (deletionCommit) {
            deletionCommit(commit);
          } else {
            commit();
          }
        }
      : deletionCommit;
    const write = () => {
      assertAgentDeletionDatabaseCleanupAccess(database, options);
      assertAgentCreationClaimAccess(database, options);
      return operation(database);
    };
    if (singleStatement && !withCommit && !isPostgresSqlConnection(database.db)) {
      return runWithSqliteBusyTimeout(
        database.db,
        writeOptions.busyTimeoutMs ?? AUROTRONE_SQLITE_BUSY_TIMEOUT_MS,
        () => runSqliteSingleStatementSync(database.db, write),
      );
    }
    return withSqlitePostCommitPublications(database.db, () =>
      runSqliteImmediateTransactionSync(database.db, write, {
        busyTimeoutMs: writeOptions.busyTimeoutMs ?? AUROTRONE_SQLITE_BUSY_TIMEOUT_MS,
        databaseLabel: database.path,
        ...writeOptions,
        operationLabel: writeOptions.operationLabel ?? "agent.write",
        withCommit,
      }),
    );
  }

  function withAurotroneAgentDatabaseAsync<T>(
    inputOptions: AurotroneAgentDatabaseOptions,
    operation: (database: AurotroneAgentDatabase) => T | Promise<T>,
    assertCurrent?: () => void,
    signal?: AbortSignal,
  ): Promise<T> {
    const run = () =>
      runAgentDatabaseAsync(inputOptions, operation, assertCurrent, signal, "native");
    const scope = getAurotroneDatabaseMaintenanceScope();
    return scope ? scope.run(run) : run();
  }

  function withAurotroneAgentDatabaseRuntime<T>(
    inputOptions: AurotroneAgentDatabaseOptions,
    operation: (database: AurotroneAgentDatabase) => T | Promise<T>,
    assertCurrent?: () => void,
    signal?: AbortSignal,
    onRegistryChange?: AgentDatabaseRequestExecutionSource["onRegistryChange"],
  ): Promise<T> {
    const run = () =>
      runAgentDatabaseAsync(
        inputOptions,
        operation,
        assertCurrent,
        signal,
        undefined,
        undefined,
        onRegistryChange,
      );
    const scope = getAurotroneDatabaseMaintenanceScope();
    return scope ? scope.run(run) : run();
  }

  function withAurotroneAgentDatabaseRuntimeFromExecution<T>(
    inputOptions: AurotroneAgentDatabaseOptions,
    execution: AurotroneAgentDatabaseAdmissionExecution,
    operation: (database: AurotroneAgentDatabase) => T | Promise<T>,
    assertCurrent?: () => void,
    signal?: AbortSignal,
  ): Promise<T> {
    const agentId = normalizeAgentId(inputOptions.agentId);
    const pathname = resolveAurotroneAgentSqlitePath({ ...inputOptions, agentId });
    const assertExecutionCurrent = () => {
      execution.assertCurrent();
      if (execution.agentId !== agentId || execution.path !== pathname) {
        throw new Error("Agent runtime admission differs from its captured execution");
      }
      assertCurrent?.();
    };
    const run = () =>
      runAgentDatabaseAsync(
        inputOptions,
        operation,
        assertExecutionCurrent,
        signal,
        undefined,
        execution,
      );
    const scope = getAurotroneDatabaseMaintenanceScope();
    return scope ? scope.run(run) : run();
  }

  async function runAgentDatabaseAsync<T>(
    inputOptions: AurotroneAgentDatabaseOptions,
    operation: (database: AurotroneAgentDatabase) => T | Promise<T>,
    assertCurrent?: () => void,
    signal?: AbortSignal,
    prepared?: "native" | "worker",
    execution?: AurotroneAgentDatabaseAdmissionExecution,
    onRegistryChange?: AgentDatabaseRequestExecutionSource["onRegistryChange"],
  ): Promise<T> {
    signal?.throwIfAborted();
    assertCurrent?.();
    const options = {
      ...inputOptions,
      env: cloneEnvWithPlatformSemantics(inputOptions.env ?? process.env),
    };
    const agentId = normalizeAgentId(options.agentId);
    const pathname = resolveAurotroneAgentSqlitePath({ ...options, agentId });
    assertAgentDatabaseWriteAllowed(pathname);
    options.env.AUROTRONE_STATE_DIR = resolveStateDir(options.env);
    options.path = pathname;
    if (cache.terminal.peek(pathname)) {
      await revalidateAgentDatabaseTerminalOpenAsync(pathname, assertCurrent, signal);
    }
    const cached = cache.databases.get(pathname);
    const schema = getAurotroneAgentDatabaseValidationForTransfer({
      agentId,
      path: pathname,
    })?.schema;
    if (
      !prepared &&
      isMainThread &&
      (!cached?.db.isOpen || !schema || Atomics.load(new Int32Array(schema.valid), 0) !== 1) &&
      !cache.pending.has(pathname)
    ) {
      return withWorkerAdmission(
        options,
        assertCurrent,
        signal,
        (preparation) =>
          runAgentDatabaseAsync(
            options,
            operation,
            assertCurrent,
            signal,
            preparation,
            execution,
            onRegistryChange,
          ),
        execution,
        onRegistryChange,
      );
    }
    const existing = cache.pending.get(pathname);
    if (existing?.agentId !== undefined && existing.agentId !== agentId) {
      throw new Error(`Agent database ${pathname} is opening for ${existing.agentId}`);
    }
    if (existing?.controller.signal.aborted) {
      return existing.promise.then(
        () =>
          runAgentDatabaseAsync(
            options,
            operation,
            assertCurrent,
            signal,
            prepared,
            execution,
            onRegistryChange,
          ),
        () =>
          runAgentDatabaseAsync(
            options,
            operation,
            assertCurrent,
            signal,
            prepared,
            execution,
            onRegistryChange,
          ),
      );
    }
    const pending =
      existing ??
      startAurotroneAgentDatabaseAdmission(
        options,
        agentId,
        pathname,
        assertCurrent,
        prepared === "worker",
      );
    pending.operations += 1;
    const work = racePromiseWithAbortSignal(pending.promise, signal)
      .then((database) => {
        signal?.throwIfAborted();
        assertAgentDatabaseOperationCurrent(database, options, pending, assertCurrent);
        observeAurotroneDatabaseMaintenanceResource(database.db);
        return operation(database);
      })
      .finally(() => {
        pending.operations -= 1;
        if (!pending.operations) {
          if (!pending.releaseBorrow) {
            pending.controller.abort(new Error("Agent database admission has no waiting callers"));
          }
          pending.releaseBorrow?.();
        }
      });
    return work;
  }

  function withAurotroneAgentDatabaseAdmission<T>(
    inputOptions: AurotroneAgentDatabaseOptions,
    withAdmission: AurotroneAgentDatabaseWriteAdmission,
    operation: (database: AurotroneAgentDatabase) => T | Promise<T>,
  ): Promise<T> {
    const run = () => runAgentDatabaseAdmission(inputOptions, withAdmission, operation);
    const scope = getAurotroneDatabaseMaintenanceScope();
    return scope ? scope.run(() => scope.track(run())) : run();
  }

  async function runAgentDatabaseAdmission<T>(
    inputOptions: AurotroneAgentDatabaseOptions,
    withAdmission: AurotroneAgentDatabaseWriteAdmission,
    operation: (database: AurotroneAgentDatabase) => T | Promise<T>,
  ): Promise<T> {
    const options = {
      ...inputOptions,
      env: cloneEnvWithPlatformSemantics(inputOptions.env ?? process.env),
    };
    const agentId = normalizeAgentId(options.agentId);
    const pathname = resolveAurotroneAgentSqlitePath({ ...options, agentId });
    assertAgentDatabaseWriteAllowed(pathname);
    if (cache.terminal.peek(pathname)) {
      await revalidateAgentDatabaseTerminalOpenAsync(pathname);
    }
    const existing = cache.pending.get(pathname);
    if (existing) {
      if (existing.agentId !== agentId) {
        throw new Error(`Agent database ${pathname} is opening for ${existing.agentId}`);
      }
      try {
        await existing.promise;
      } catch (error) {
        if (!existing.controller.signal.aborted) {
          throw error;
        }
      }
      return withAurotroneAgentDatabaseAdmission(options, withAdmission, operation);
    }
    const admission = createAurotroneAgentDatabaseAdmission(agentId, pathname);
    const { pending } = admission;
    void pending.promise.catch(() => {});
    pending.operations += 1;
    const steps = openSteps(options, pending);
    let check: SqliteIntegrityCheck | undefined;
    let failure: { error: unknown } | undefined;
    let suspended = false;
    try {
      while (true) {
        const outcome = await withAdmission(async (assertCurrent, validation, integrityRevoked) => {
          suspended = false;
          assertAgentDatabaseOpenAuthority(steps, () => {
            assertCurrent();
            assertAurotroneAgentDatabaseAdmissionCurrent(options, pending);
          });
          pending.validation = validation;
          pending.integrityRevoked = integrityRevoked;
          const step = failure ? steps.throw(failure.error) : steps.next();
          if (!step.done) {
            suspended = true;
            return { done: false as const, check: step.value };
          }
          pending.releaseBorrow = retainAgentDatabase(step.value.db);
          admission.complete(step.value);
          const assertOperationCurrent = () =>
            assertAgentDatabaseOperationCurrent(step.value, options, pending, assertCurrent);
          assertOperationCurrent();
          const flushMaintenance =
            isMainThread || isPostgresSqlConnection(step.value.db)
              ? undefined
              : registerDeferredSqliteWalWriteAdmission(step.value.db);
          flushMaintenance?.(assertOperationCurrent);
          const result = await operation(step.value);
          flushMaintenance?.(assertOperationCurrent);
          return { done: true as const, result };
        });
        if (outcome.done) {
          return outcome.result;
        }
        check = outcome.check;
        failure = undefined;
        try {
          pending.controller.signal.throwIfAborted();
          (isMainThread ? runSqliteIntegrityCheckInWorkerSync : runSqliteIntegrityCheckSync)(check);
        } catch (error) {
          failure = { error };
        }
      }
    } catch (error) {
      const failures = [error];
      if (suspended) {
        const cancellation = new Error(`Agent database admission failed: ${pathname}`, {
          cause: error,
        });
        try {
          steps.throw(cancellation);
        } catch (cleanupError) {
          if (cleanupError !== cancellation) {
            failures.push(cleanupError);
          }
        }
      }
      const terminalFailure =
        failures.length === 1
          ? error
          : new AggregateError(failures, "Agent database admission and cleanup failed", {
              cause: error,
            });
      admission.fail(terminalFailure);
      throw terminalFailure;
    } finally {
      pending.operations -= 1;
      if (!pending.operations) {
        pending.releaseBorrow?.();
      }
    }
  }

  function createAurotroneAgentDatabaseAdmission(agentId: string, pathname: string) {
    assertAgentDatabaseResourceAdmission({ agentId, path: pathname });
    const completion = createDeferredCore<AurotroneAgentDatabase>();
    const pending: PendingAgentDatabaseOpen = {
      agentId,
      path: pathname,
      controller: new AbortController(),
      promise: completion.promise,
      operations: 0,
    };
    cache.pending.set(pathname, pending);
    cache.activePending.add(pending);
    const retire = () => {
      if (cache.pending.get(pathname) === pending) {
        cache.pending.delete(pathname);
      }
      cache.activePending.delete(pending);
    };
    return {
      pending,
      complete: (database: AurotroneAgentDatabase) => {
        retire();
        if (
          pending.controller.signal.aborted ||
          cache.databases.get(pathname) !== database ||
          !database.db.isOpen
        ) {
          const error =
            pending.controller.signal.reason ??
            new Error(`Agent database closed before admission completed: ${pathname}`);
          completion.reject(error);
          throw error;
        }
        completion.resolve(database);
      },
      fail: (error: unknown) => {
        retire();
        completion.reject(error);
      },
    };
  }

  function assertAurotroneAgentDatabaseAdmissionCurrent(
    options: AurotroneAgentDatabaseOptions,
    pending: PendingAgentDatabaseOpen,
  ): void {
    const pathname = pending.path;
    pending.controller.signal.throwIfAborted();
    assertAgentDatabaseAdmitted(pending.agentId, { env: options.env });
    if (cache.pending.get(pathname) !== pending) {
      throw new Error(`Agent database open was replaced: ${pathname}`);
    }
    assertAgentCreationClaimCurrent(options);
    getAgentDeletionDatabaseCleanup(options)?.assertCurrent();
    pending.assertHeld?.();
  }

  function startAurotroneAgentDatabaseAdmission(
    options: AurotroneAgentDatabaseOptions,
    agentId: string,
    pathname: string,
    assertCurrent?: () => void,
    workerPrepared = false,
  ): PendingAgentDatabaseOpen {
    const admission = createAurotroneAgentDatabaseAdmission(agentId, pathname);
    const { pending } = admission;
    pending.workerPrepared = workerPrepared;
    const operation = openSteps(options, pending);
    void (async () => {
      assertAgentDatabaseOpenAuthority(operation, assertCurrent);
      let step = operation.next();
      while (!step.done) {
        let failure: unknown;
        let failed = false;
        try {
          await assertSqliteIntegrityInWorker(
            pathname,
            AUROTRONE_SQLITE_BUSY_TIMEOUT_MS,
            pending.controller.signal,
            undefined,
            step.value.timing,
            {
              check: step.value.check,
              schemaOnly: step.value.schemaOnly,
              tables: step.value.tables,
            },
          );
        } catch (error) {
          failure = error;
          failed = true;
        }
        assertAgentDatabaseOpenAuthority(operation, () => {
          assertAurotroneAgentDatabaseAdmissionCurrent(options, pending);
          assertCurrent?.();
        });
        step = failed ? operation.throw(failure) : operation.next();
      }
      pending.releaseBorrow = retainAgentDatabase(step.value.db);
      return step.value;
    })()
      .then(admission.complete, admission.fail)
      .catch(admission.fail);
    return pending;
  }

  return {
    openAurotroneAgentDatabase,
    openAurotroneAgentDatabaseInWorker,
    runAurotroneAgentWriteTransaction,
    withAurotroneAgentDatabaseAsync,
    withAurotroneAgentDatabaseRuntime,
    withAurotroneAgentDatabaseRuntimeFromExecution,
    withAurotroneAgentDatabaseAdmission,
  };
}
