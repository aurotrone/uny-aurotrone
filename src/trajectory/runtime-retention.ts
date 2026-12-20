import { setImmediate as nextTurn } from "node:timers/promises";
import { createSessionWorkerExecutionSource } from "../config/sessions/session-worker-execution-source.js";
import { createSubsystemLogger } from "../logging/subsystem.js";
import { runInDetachedAsyncContext } from "../shared/detached-async-context.js";
import type { AurotroneAgentDatabaseOptions } from "../state/aurotrone-agent-db-contract.js";
import { registerAurotroneAgentDatabaseAsyncResource } from "../state/aurotrone-agent-db-resources.js";
import type {
  AgentDatabaseExecutionFileIdentity,
  AgentDatabaseExecutionScope,
  AurotroneAgentDatabaseExecution,
} from "../state/aurotrone-agent-execution-contract.js";
import { captureAurotroneAgentDatabaseExecutionAsync } from "../state/aurotrone-agent-execution.js";
import { runAurotroneAgentWorkerWrite } from "../state/aurotrone-agent-write-admission.js";
import { registerAurotroneStateDatabaseAsyncResource } from "../state/aurotrone-state-db-cache.js";
import { resolveAurotroneStateSqlitePath } from "../state/aurotrone-state-db.paths.js";
import { captureAurotroneStateReadContext } from "../state/aurotrone-state-worker-context.js";
import { maintainTrajectoryLogs } from "./runtime-log-store.js";
import type { TrajectoryRuntimeRetentionPolicy } from "./runtime-retention.contract.js";
import { invalidateTrajectoryRuntimeWindowFacts } from "./runtime-window-facts.js";

const log = createSubsystemLogger("trajectory");
const CONFLICT_RETRY_MS = 60_000;
const SWEEP_INTERVAL_MS = 60 * 60 * 1_000;
type RetentionState = {
  sweptAt?: number;
  retryAt?: number;
  archiveRetryAt?: number;
  sweptPolicy?: TrajectoryRuntimeRetentionPolicy;
  archiveAcknowledgedThrough?: number;
  sweptAcknowledgedThrough?: number;
  pending?: Promise<void>;
};
const states = new WeakMap<AgentDatabaseExecutionFileIdentity, RetentionState>();

function trajectoryRuntimeRetentionState(owner: AgentDatabaseExecutionFileIdentity) {
  let state = states.get(owner);
  if (!state) {
    state = {};
    states.set(owner, state);
  }
  return state;
}

function observeCleanupFailure(pending: Promise<void>) {
  runInDetachedAsyncContext(() => {
    void pending.catch((error: unknown) => {
      log.warn(`Trajectory retention cleanup failed: ${String(error)}`);
    });
  });
}

export function recordTrajectoryArchiveAcknowledgement(
  identity: AgentDatabaseExecutionFileIdentity,
  acknowledgedThrough: number,
) {
  const state = trajectoryRuntimeRetentionState(identity);
  state.archiveAcknowledgedThrough = Math.max(
    state.archiveAcknowledgedThrough ?? 0,
    acknowledgedThrough,
  );
}

export function scheduleSqliteTrajectoryRuntimeRetention(params: {
  identity: AgentDatabaseExecutionFileIdentity;
  options: AurotroneAgentDatabaseOptions;
  sessionId: string;
  readRetentionPolicy: () => TrajectoryRuntimeRetentionPolicy;
  assertCurrent?(this: void): void;
}): Promise<void> | undefined {
  const { identity, options, readRetentionPolicy, assertCurrent: assertSourceCurrent } = params;
  const state = trajectoryRuntimeRetentionState(identity);
  if (state.pending) {
    return state.pending;
  }
  let policy: TrajectoryRuntimeRetentionPolicy;
  try {
    policy = readRetentionPolicy();
  } catch (error) {
    log.warn(`Trajectory retention deferred: ${String(error)}`);
    return undefined;
  }
  const matchesPolicy = (other: TrajectoryRuntimeRetentionPolicy | undefined) =>
    other?.trajectoryArchiveGuard === policy.trajectoryArchiveGuard &&
    other?.maxGlobalRuntimeBytes === policy.maxGlobalRuntimeBytes;
  const now = Date.now();
  const acknowledgementPending =
    policy.trajectoryArchiveGuard &&
    (state.archiveAcknowledgedThrough ?? 0) > (state.sweptAcknowledgedThrough ?? 0);
  const scanDue =
    state.sweptAt === undefined ||
    now < state.sweptAt ||
    now >= (state.retryAt ?? state.sweptAt + SWEEP_INTERVAL_MS) ||
    !matchesPolicy(state.sweptPolicy) ||
    (acknowledgementPending && state.retryAt === undefined);
  if (!scanDue && !(policy.trajectoryArchiveGuard && now >= (state.archiveRetryAt ?? Infinity))) {
    return undefined;
  }
  const retry = state.retryAt !== undefined;
  state.archiveRetryAt = policy.trajectoryArchiveGuard ? now + CONFLICT_RETRY_MS : undefined;
  if (scanDue) {
    state.sweptAt = now;
    state.retryAt = acknowledgementPending ? now + CONFLICT_RETRY_MS : undefined;
    state.sweptPolicy = { ...policy };
  }
  const controller = new AbortController();
  let unregister: (() => void) | undefined;
  let unregisterRoot: (() => void) | undefined;
  const close = async () => {
    controller.abort();
    await state.pending;
  };
  let execution: AurotroneAgentDatabaseExecution | undefined;
  const cleanup = async () => {
    await execution?.release();
    unregisterRoot?.();
    unregister?.();
    state.pending = undefined;
  };
  try {
    unregister = registerAurotroneAgentDatabaseAsyncResource({
      agentId: options.agentId,
      path: identity.nativeLocation,
      revoke: () => controller.abort(),
      close,
    });
    const root = captureAurotroneStateReadContext(resolveAurotroneStateSqlitePath(options.env));
    unregisterRoot = registerAurotroneStateDatabaseAsyncResource({
      admission: root.admission,
      close,
    });
  } catch (error) {
    log.warn(`Trajectory retention deferred until the next sweep: ${String(error)}`);
    state.pending = cleanup();
    observeCleanupFailure(state.pending);
    return state.pending;
  }
  state.pending = runInDetachedAsyncContext(async () => {
    let deleted = 0;
    let deletedBytes = 0;
    let outcome = "revoked";
    let archiveLagMs: number | null = null;
    let archiveBackfillComplete: boolean | undefined;
    let headroom: number | undefined;
    try {
      const retained = await captureAurotroneAgentDatabaseExecutionAsync(options, {
        expectedIdentity: identity,
      });
      execution = retained;
      await nextTurn(undefined, { signal: controller.signal });
      const assertCurrent = () => {
        controller.signal.throwIfAborted();
        retained.assertCurrent();
        assertSourceCurrent?.();
        if (!matchesPolicy(readRetentionPolicy())) {
          state.retryAt = Date.now();
          throw new Error(
            "Trajectory retention policy changed during sweep; retrying on the next append",
          );
        }
      };
      const source = createSessionWorkerExecutionSource(
        assertCurrent,
        "Trajectory retention authority expired",
      );
      const execute = async <T>(operation: (worker: AgentDatabaseExecutionScope) => Promise<T>) => {
        assertCurrent();
        const result = await runAurotroneAgentWorkerWrite(
          options,
          () => retained.runExisting(source, operation),
          undefined,
          controller.signal,
        );
        if (result === undefined) {
          throw new Error("Trajectory retention database disappeared before deletion");
        }
        return result;
      };
      const result = await maintainTrajectoryLogs(
        options,
        execute,
        assertCurrent,
        now,
        policy,
        scanDue
          ? {
              sessionId: params.sessionId,
              invalidate: () => invalidateTrajectoryRuntimeWindowFacts(identity),
            }
          : undefined,
      );
      deleted = result.deleted;
      deletedBytes = result.deletedBytes;
      archiveLagMs = result.status.oldestUnacknowledgedAgeMs;
      archiveBackfillComplete = result.status.backfillComplete;
      headroom = policy.trajectoryArchiveGuard ? result.headroom : undefined;
      if (scanDue) {
        state.sweptAcknowledgedThrough = result.status.acknowledgedThrough;
        state.retryAt = result.refresh && !retry ? Date.now() + CONFLICT_RETRY_MS : undefined;
      }
      if (!result.status.more) {
        state.archiveRetryAt = undefined;
      }
      outcome = !scanDue ? "backfill only" : result.refresh ? "snapshot changed" : "complete";
    } catch (error) {
      outcome = controller.signal.aborted ? "revoked" : `deferred: ${String(error)}`;
    } finally {
      if (state.archiveRetryAt !== undefined) {
        state.archiveRetryAt = Date.now() + CONFLICT_RETRY_MS;
      }
      const summary = `Trajectory retention for agent ${options.agentId}: ${outcome}; deleted ${deleted} runs (${deletedBytes} logical bytes)`;
      const archive = policy.trajectoryArchiveGuard
        ? `; archive lag ms=${archiveLagMs ?? "none"}, backfill complete=${archiveBackfillComplete ?? "unknown"}, logical headroom bytes=${headroom ?? "unknown"}`
        : "";
      if (outcome.startsWith("deferred:") || (headroom !== undefined && headroom < 0)) {
        log.warn(summary + archive);
      } else {
        log.info(summary + archive);
      }
      await cleanup();
    }
  });
  observeCleanupFailure(state.pending);
  return state.pending;
}
