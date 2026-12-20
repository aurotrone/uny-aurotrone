import { runtimeProcessEntrypoints } from "../../infra/runtime-process-entrypoints.js";
import { resolveRuntimeWorkerUrl } from "../../infra/runtime-worker-url.js";
import { isSqliteLockError } from "../../infra/sqlite-error-diagnostics.js";
import { createSqliteLifecycleAggregateError } from "../../infra/sqlite-lifecycle-errors.js";
import type { AurotroneAgentDatabaseExecution } from "../../state/aurotrone-agent-execution-contract.js";
import { captureAurotroneAgentDatabaseExecutionAsync } from "../../state/aurotrone-agent-execution.js";
import { openAurotroneAgentSqliteWorkerStore } from "../../state/aurotrone-agent-worker-store.js";
import { runAurotroneAgentWriteAdmission } from "../../state/aurotrone-agent-write-admission.js";
import { resolveAurotroneStateSqlitePath } from "../../state/aurotrone-state-db.paths.js";
import {
  hydrateAurotroneStateWorkerError,
  retainAurotroneStateWorkerErrorPayload,
  type AurotroneStateWorkerErrorPayload,
} from "../../state/aurotrone-state-worker-error.js";
import { authProfilesLog, reportCommittedInlineAuthFailure } from "./constants.js";
import type {
  InlineAuthFailureInput,
  InlineAuthFailureOperations,
  InlineAuthFailureReceipt,
} from "./inline-usage-kernel.js";
import { publishInlineAuthFailure } from "./inline-usage-publication.js";
import {
  prepareAuthProfileMigrationCandidates,
  assertAuthProfileMigrationStateAtDatabasePath,
} from "./legacy-source-diagnostic.js";
import { resolveLegacyAuthProfileSourceCandidates } from "./legacy-source-files.js";
import { withAuthProfileCleanup } from "./operation-cleanup.js";
import { resolveSharedAuthStoreOwnership, resolveSharedAuthStorePath } from "./path-resolve.js";
import { invalidateRuntimeAuthProfileStoreSnapshotsForOwner } from "./runtime-snapshots.js";
import { loadPersistedAuthProfileStoreFromRows } from "./sqlite-read.js";
import {
  prepareAuthProfileWriteTransactionAsync,
  prepareAuthProfileWriteEnvironment,
  resolveAuthProfileDatabasePath,
  resolveAuthProfileDatabaseOwnerId,
} from "./sqlite.js";
import {
  getScopedAuthProfileEnv,
  getScopedSharedAuthStore,
  resolveRuntimeAuthProfileAgentDir,
} from "./store.js";
import { reserveAuthProfileUsagePreparation, runAuthProfileUsage } from "./usage-lifecycle.js";

function inlineAuthFailureError(payload: AurotroneStateWorkerErrorPayload): Error {
  const error = new Error("Auth usage transaction failed");
  retainAurotroneStateWorkerErrorPayload(error, payload);
  return hydrateAurotroneStateWorkerError(error, { includeOrdinary: true });
}

export async function persistInlineAuthFailure(
  agentDir: string,
  input: Omit<InlineAuthFailureInput, "expectedCredentials" | "inheritedUsageStats">,
): Promise<InlineAuthFailureReceipt | null> {
  const effectiveAgentDir = resolveRuntimeAuthProfileAgentDir(agentDir);
  const env = prepareAuthProfileWriteEnvironment({ env: getScopedAuthProfileEnv() });
  if (!effectiveAgentDir) {
    throw new Error("Inline auth failure requires its selected agent directory");
  }
  const databasePath = resolveAuthProfileDatabasePath(effectiveAgentDir);
  return runAuthProfileUsage(async () => {
    const captured = captureAurotroneAgentDatabaseExecutionAsync({
      path: databasePath,
      agentId: resolveAuthProfileDatabaseOwnerId(effectiveAgentDir),
      env,
    }).then(
      (value) => ({ ok: true, value }) as const,
      (error: unknown) => ({ ok: false, error }) as const,
    );
    const inheritedUsageStats = structuredClone(getScopedSharedAuthStore()?.usageStats);
    let transferred = false;
    const reservation = reserveAuthProfileUsagePreparation([
      resolveAurotroneStateSqlitePath(env),
      databasePath,
    ]);
    try {
      await reservation.ready;
      const result = await captured;
      if (!result.ok) {
        throw result.error;
      }
      const execution = result.value;
      const prepared = await prepareAuthProfileWriteTransactionAsync(
        effectiveAgentDir,
        { env },
        () => execution.assertCurrent(),
      );
      transferred = true;
      return await persistPreparedInlineAuthFailure(
        effectiveAgentDir,
        input,
        prepared,
        execution,
        inheritedUsageStats,
      );
    } finally {
      try {
        const result = await captured;
        if (!transferred && result.ok) {
          await result.value.release();
        }
      } finally {
        reservation.release();
      }
    }
  });
}

async function persistPreparedInlineAuthFailure(
  effectiveAgentDir: string | undefined,
  input: Omit<InlineAuthFailureInput, "expectedCredentials" | "inheritedUsageStats">,
  prepared: Awaited<ReturnType<typeof prepareAuthProfileWriteTransactionAsync>>,
  execution: AurotroneAgentDatabaseExecution,
  inheritedUsageStats: InlineAuthFailureInput["inheritedUsageStats"],
): Promise<InlineAuthFailureReceipt | null> {
  const { databaseTarget, sharedOwner } = prepared;
  if (databaseTarget.kind !== "agent") {
    throw new Error("Inline auth failure requires its selected agent database");
  }
  const owner = {
    ...sharedOwner,
    databasePath: databaseTarget.path,
    get databaseIdentity() {
      return execution.fileIdentity;
    },
  };
  const candidates = resolveLegacyAuthProfileSourceCandidates({
    agentDir: effectiveAgentDir,
    env: owner.env,
  });
  let durableReceipt: InlineAuthFailureReceipt | undefined;
  let failure: { error: unknown } | undefined;
  const assertCurrent = () => {
    execution.assertCurrent();
    if (
      resolveSharedAuthStorePath(owner.env) !== owner.sharedDatabasePath ||
      resolveSharedAuthStoreOwnership(owner.env).location !== owner.location
    ) {
      throw new Error("Auth profile shared owner changed before write admission");
    }
    assertAuthProfileMigrationStateAtDatabasePath(owner.databasePath);
  };
  const runWithAdmission = async (): Promise<InlineAuthFailureReceipt | null> => {
    try {
      return await runAurotroneAgentWriteAdmission(
        databaseTarget,
        async () => {
          const client = await openAurotroneAgentSqliteWorkerStore<InlineAuthFailureOperations>(
            databaseTarget,
            { execution },
            {
              moduleUrl: resolveRuntimeWorkerUrl(runtimeProcessEntrypoints.authProfileInlineUsage),
              input: {},
            },
          );
          const executionResult = await withAuthProfileCleanup(
            () =>
              client.run(async (scope) => {
                const readTarget = () =>
                  scope.execute({ type: "authProfiles.inlineSnapshot", input: undefined });
                const rows = await readTarget();
                const store = loadPersistedAuthProfileStoreFromRows(rows, owner.databasePath);
                await prepareAuthProfileMigrationCandidates({
                  databasePath: owner.databasePath,
                  candidates,
                  hasCredentials: Object.keys(store?.profiles ?? {}).length > 0,
                  assertCurrent,
                });
                assertCurrent();
                const result = await scope.execute({
                  type: "authProfiles.inlineFailure",
                  input: {
                    ...input,
                    inheritedUsageStats,
                    expectedCredentials: rows.store.status === "readable" ? rows.store.raw : null,
                  },
                });
                if (!result.ok) {
                  return result;
                }
                const { receipt } = result;
                durableReceipt = receipt;
                try {
                  await publishInlineAuthFailure(owner, receipt, readTarget, assertCurrent);
                } catch (error) {
                  invalidateRuntimeAuthProfileStoreSnapshotsForOwner(owner);
                  reportCommittedInlineAuthFailure(
                    "auth usage committed but publication failed",
                    error,
                  );
                }
                return result;
              }, assertCurrent),
            async (outcome) => {
              try {
                await client.close();
              } catch (cleanupError) {
                if (!outcome.ok) {
                  throw new AggregateError(
                    [outcome.error, cleanupError],
                    "Auth usage and owner cleanup failed",
                    { cause: cleanupError },
                  );
                }
                if (!outcome.value.ok) {
                  throw new AggregateError(
                    [inlineAuthFailureError(outcome.value.error), cleanupError],
                    "Auth usage refusal and owner cleanup failed",
                    { cause: cleanupError },
                  );
                }
                reportCommittedInlineAuthFailure(
                  "auth usage committed before owner cleanup failed",
                  cleanupError,
                );
              }
            },
          );
          if (!executionResult.ok) {
            throw inlineAuthFailureError(executionResult.error);
          }
          return executionResult.receipt;
        },
        true,
      );
    } catch (error) {
      if (durableReceipt) {
        invalidateRuntimeAuthProfileStoreSnapshotsForOwner(owner);
        reportCommittedInlineAuthFailure(
          "auth usage committed before publication or cleanup failed",
          error,
        );
        return durableReceipt;
      }
      failure = { error };
      const message = error instanceof Error ? error.message : String(error);
      authProfilesLog.warn(`auth profile store update failed: ${message}`, {
        agentDir: effectiveAgentDir,
        error: message,
      });
      if (!isSqliteLockError(error)) {
        throw error;
      }
      return null;
    }
  };
  return withAuthProfileCleanup(runWithAdmission, async () => {
    try {
      await execution.release();
    } catch (error) {
      if (durableReceipt) {
        reportCommittedInlineAuthFailure(
          "auth usage committed before captured owner release failed",
          error,
        );
      } else if (failure) {
        throw createSqliteLifecycleAggregateError(
          [failure.error, error],
          "Auth usage and captured owner release failed",
          failure.error,
        );
      } else {
        throw error;
      }
    }
  });
}
