import type { CopilotClient, CreateSessionOptions } from "@microsoft/copilot-sdk";
import {
  compactWithSafetyTimeout,
  projectSettledTurnFinalizationAttemptResult,
  resolveCompactionTimeoutMs,
  runAgentHarnessAfterCompactionHook,
  runAgentHarnessBeforeCompactionHook,
  type AgentHarness,
  type AgentHarnessAttemptParamsV2,
  type AgentHarnessV2,
  type AgentHarnessAttemptResult,
  type AgentHarnessCompactParams,
  type AgentHarnessCompactResult,
  type AgentHarnessResetParams,
} from "aurotrone/plugin-sdk/agent-harness-runtime";
import {
  isActiveTurnTainted,
  withAssistantTurnTaint,
} from "aurotrone/plugin-sdk/agent-harness-tool-runtime";
import { KeyedAsyncQueue } from "aurotrone/plugin-sdk/keyed-async-queue";
import type { CopilotAttemptParams } from "./src/attempt-types.js";
import { sessionAuthFields, sessionAuthMatches } from "./src/auth-bridge.js";
import { createCopilotByokProxy } from "./src/byok-proxy.js";
import type { ClientCreateOptions } from "./src/client-options.js";
import {
  buildCopilotCompactionHookContext,
  compactTrackedSdkSession,
  isStaleSdkSessionError,
  throwIfAborted,
  type CopilotHistoryCompactResult,
  type CopilotHistoryCompactSession,
} from "./src/history-compaction.js";
import {
  isCopilotByokUnsupportedProviderError,
  supportsCopilotByokProviderShape,
} from "./src/provider-bridge.js";
import type {
  CopilotClientPool,
  CopilotClientPoolOptions,
  PooledClient,
  PoolKey,
} from "./src/runtime.js";
import {
  deleteStoredBinding,
  lookupStoredBinding,
  registerStoredBinding,
  type CopilotSessionBinding,
  type CopilotSessionBindingStore,
} from "./src/session-bindings.js";
import {
  computeSessionCompatKey,
  computeAttemptCompactKey,
  computeCompactRequestKey,
} from "./src/session-compat.js";
export type { CopilotSessionBinding } from "./src/session-bindings.js";

type AgentHarnessIsolatedCompletion = NonNullable<AgentHarness["runIsolatedCompletionV2"]>;
type AgentHarnessIsolatedCompletionParams = Parameters<AgentHarnessIsolatedCompletion>[0];
type AgentHarnessIsolatedCompletionResult = Awaited<ReturnType<AgentHarnessIsolatedCompletion>>;
type CopilotHarnessAttemptParams = CopilotAttemptParams & {
  initialReplayState?: AgentHarnessAttemptParamsV2["initialReplayState"] & {
    journalValidated?: boolean;
    sdkSessionId?: string;
  };
};

const COPILOT_PROVIDER_IDS: ReadonlySet<string> = new Set(["github-copilot"]);

interface CreateCopilotAgentHarnessOptions {
  id?: string;
  label?: string;
  pool?: CopilotClientPool;
  poolOptions?: CopilotClientPoolOptions;
  sessionStore?: CopilotSessionBindingStore;
}

interface TrackedSession extends Omit<CopilotSessionBinding, "schemaVersion" | "updatedAt"> {
  client: CopilotClient;
  clientOptions: ClientCreateOptions;
  poolKey: PoolKey;
  sessionConfig: CreateSessionOptions;
}

type DeferredCompactionCleanupOutcome = "aborted" | "completed" | "deadline";
type DeferredCompactionCleanup = {
  abort: () => void;
  sdkSessionId: string;
};

function failedCompaction(reason: string, rawError?: string): AgentHarnessCompactResult {
  return {
    ok: false,
    compacted: false,
    reason,
    failure: { reason, ...(rawError === undefined ? {} : { rawError }) },
  };
}

export function createCopilotAgentHarness(
  options?: CreateCopilotAgentHarnessOptions,
): AgentHarnessV2 {
  let poolPromise: Promise<CopilotClientPool> | undefined;
  let createdPool: CopilotClientPool | undefined;
  let disposed = false;
  let disposePromise: Promise<void> | undefined;
  const inFlight = new Set<Promise<unknown>>();
  const bindingQueue = new KeyedAsyncQueue();
  const deferredCompactionCleanups = new Map<
    string,
    Map<Promise<DeferredCompactionCleanupOutcome>, DeferredCompactionCleanup>
  >();
  const trackedSessions = new Map<string, TrackedSession>();
  const resetBlockedStoredSessions = new Set<string>();

  async function trackOperation<T>(operation: () => Promise<T>): Promise<T> {
    const pending = operation();
    inFlight.add(pending);
    try {
      return await pending;
    } finally {
      inFlight.delete(pending);
    }
  }

  async function getPool(): Promise<CopilotClientPool> {
    if (options?.pool) {
      return options.pool;
    }
    if (!poolPromise) {
      poolPromise = (async () => {
        const { createCopilotClientPool } = await import("./src/runtime.js");
        createdPool = createCopilotClientPool(options?.poolOptions);
        return createdPool;
      })();
    }
    return poolPromise;
  }

  function removeDeferredCompactionCleanup(
    sessionId: string,
    cleanup: Promise<DeferredCompactionCleanupOutcome>,
  ): void {
    const cleanups = deferredCompactionCleanups.get(sessionId);
    if (!cleanups) {
      return;
    }
    cleanups.delete(cleanup);
    if (cleanups.size === 0) {
      deferredCompactionCleanups.delete(sessionId);
    }
  }

  async function hasPendingDeferredCompactionCleanup(sessionId: string): Promise<boolean> {
    const cleanups = deferredCompactionCleanups.get(sessionId);
    if (!cleanups) {
      return false;
    }
    const currentSdkSessionId =
      trackedSessions.get(sessionId)?.sdkSessionId ??
      (await lookupStoredBinding(options?.sessionStore, sessionId))?.sdkSessionId;
    return (
      currentSdkSessionId !== undefined &&
      [...cleanups.values()].some((cleanup) => cleanup.sdkSessionId === currentSdkSessionId)
    );
  }

  async function abortDeferredCompactionCleanups(sessionId: string): Promise<void> {
    const cleanups = deferredCompactionCleanups.get(sessionId);
    if (!cleanups) {
      return;
    }
    const pending = [...cleanups.entries()];
    for (const [, cleanup] of pending) {
      cleanup.abort();
    }
    await Promise.allSettled(pending.map(([cleanup]) => cleanup));
  }

  async function runHarnessAttempt(
    params: CopilotHarnessAttemptParams,
    operation: "attempt" | "settled-tool-finalization",
  ): Promise<AgentHarnessAttemptResult> {
    return trackOperation(async () => {
      if (disposed) {
        throw new Error("[copilot] harness has been disposed; cannot start new attempts");
      }
      const { resolvePoolAcquire, runCopilotAttempt } = await import("./src/attempt.js");
      const pool = await getPool();
      let poolAcquire: ReturnType<typeof resolvePoolAcquire>;
      try {
        poolAcquire = resolvePoolAcquire(params as never);
      } catch (error) {
        if (operation === "attempt" && isCopilotByokUnsupportedProviderError(error)) {
          return runCopilotAttempt(params, { pool });
        }
        throw error;
      }
      const aurotroneSessionId =
        params.sessionPersistence === "detached" ? undefined : params.sessionId;

      const currentCompatKey = computeSessionCompatKey(params);
      const currentCompactKey = computeAttemptCompactKey(params);
      const resumableBinding = aurotroneSessionId
        ? await bindingQueue.enqueue(aurotroneSessionId, async () => {
            const replayBlocked =
              (await hasPendingDeferredCompactionCleanup(aurotroneSessionId)) ||
              resetBlockedStoredSessions.has(aurotroneSessionId);
            if (replayBlocked) {
              return undefined;
            }
            const tracked = trackedSessions.get(aurotroneSessionId);
            const stored = tracked
              ? undefined
              : await lookupStoredBinding(options?.sessionStore, aurotroneSessionId);
            const binding = tracked ?? stored;
            return binding?.compatKey === currentCompatKey ? binding : undefined;
          })
        : undefined;
      const resumableSessionId = resumableBinding?.sdkSessionId;
      if (operation === "settled-tool-finalization" && !resumableSessionId) {
        throw new Error(
          "[copilot] cannot safely finalize a settled tool turn without its compatible SDK session",
        );
      }
      const effectiveParams: CopilotHarnessAttemptParams = resumableSessionId
        ? ({
            ...params,
            initialReplayState: {
              ...(operation === "attempt" ? params.initialReplayState : undefined),
              ...(resumableBinding?.journalVersion === 1 ? { journalValidated: true } : {}),
              sdkSessionId: resumableSessionId,
            },
          } as CopilotHarnessAttemptParams)
        : params;

      const result = await runCopilotAttempt(effectiveParams, {
        pool,
        ...(operation === "settled-tool-finalization" ? { operation } : {}),
        onSessionEstablished:
          operation === "attempt" && aurotroneSessionId
            ? ({ compactionSessionConfig, sdkSessionId, pooledClient, sessionConfig }) =>
                bindingQueue.enqueue(aurotroneSessionId, async () => {
                  const tracked: TrackedSession = {
                    sdkSessionId,
                    client: pooledClient.client,
                    clientOptions: poolAcquire.options,
                    compatKey: currentCompatKey,
                    compactKey: currentCompactKey,
                    poolKey: pooledClient.key,
                    sessionConfig: compactionSessionConfig ?? sessionConfig,
                    ...sessionAuthFields(poolAcquire.auth),
                  };
                  await registerStoredBinding(options?.sessionStore, aurotroneSessionId, tracked);
                  trackedSessions.set(aurotroneSessionId, tracked);
                  resetBlockedStoredSessions.delete(aurotroneSessionId);
                })
            : undefined,
        onDeferredCompaction: aurotroneSessionId
          ? ({ abort, cleanup, sdkSessionId }) =>
              bindingQueue.enqueue(aurotroneSessionId, async () => {
                const trackedBinding = trackedSessions.get(aurotroneSessionId);
                const storedBinding = await lookupStoredBinding(
                  options?.sessionStore,
                  aurotroneSessionId,
                );
                const ownsTrackedSession = trackedBinding?.sdkSessionId === sdkSessionId;
                const ownsStoredSession = storedBinding?.sdkSessionId === sdkSessionId;
                if (!ownsTrackedSession && !ownsStoredSession) {
                  return;
                }
                resetBlockedStoredSessions.add(aurotroneSessionId);
                const bindingCleanup = cleanup.then((outcome) =>
                  bindingQueue.enqueue(aurotroneSessionId, async () => {
                    const currentTracked = trackedSessions.get(aurotroneSessionId);
                    const currentStored = await lookupStoredBinding(
                      options?.sessionStore,
                      aurotroneSessionId,
                    );
                    const stillOwnsTrackedSession = currentTracked?.sdkSessionId === sdkSessionId;
                    const stillOwnsStoredSession = currentStored?.sdkSessionId === sdkSessionId;
                    if (outcome === "completed") {
                      if (stillOwnsTrackedSession || stillOwnsStoredSession) {
                        resetBlockedStoredSessions.delete(aurotroneSessionId);
                      }
                      return outcome;
                    }
                    if (stillOwnsTrackedSession) {
                      trackedSessions.delete(aurotroneSessionId);
                    }
                    if (stillOwnsStoredSession) {
                      await deleteStoredBinding(options?.sessionStore, aurotroneSessionId);
                    }
                    if (stillOwnsTrackedSession || stillOwnsStoredSession) {
                      resetBlockedStoredSessions.add(aurotroneSessionId);
                    }
                    return outcome;
                  }),
                );
                const cleanups =
                  deferredCompactionCleanups.get(aurotroneSessionId) ??
                  new Map<Promise<DeferredCompactionCleanupOutcome>, DeferredCompactionCleanup>();
                cleanups.set(bindingCleanup, { abort, sdkSessionId });
                deferredCompactionCleanups.set(aurotroneSessionId, cleanups);
                void bindingCleanup.then(
                  () => removeDeferredCompactionCleanup(aurotroneSessionId, bindingCleanup),
                  () => removeDeferredCompactionCleanup(aurotroneSessionId, bindingCleanup),
                );
              })
          : undefined,
      });
      if (operation === "attempt" && aurotroneSessionId) {
        const attemptResult = result as AgentHarnessAttemptResult & {
          journalValidated?: boolean;
          sdkSessionId?: string;
        };
        const sdkSessionId = attemptResult.sdkSessionId;
        await bindingQueue.enqueue(aurotroneSessionId, async () => {
          const trackedSession = trackedSessions.get(aurotroneSessionId);
          if (sdkSessionId && trackedSession?.sdkSessionId === sdkSessionId) {
            const { journalVersion: _journalVersion, ...baseTracked } = trackedSession;
            const nextTracked: TrackedSession = {
              ...baseTracked,
              ...(attemptResult.journalValidated ? { journalVersion: 1 } : {}),
            };
            await registerStoredBinding(options?.sessionStore, aurotroneSessionId, nextTracked);
            trackedSessions.set(aurotroneSessionId, nextTracked);
          }
        });
      }
      return result;
    });
  }

  async function runIsolatedCompletionV2(
    params: AgentHarnessIsolatedCompletionParams,
  ): Promise<AgentHarnessIsolatedCompletionResult> {
    return trackOperation(async () => {
      if (disposed) {
        throw new Error("[copilot] harness has been disposed; cannot start isolated completion");
      }
      const { runCopilotIsolatedCompletion } = await import("./src/isolated-completion.js");
      return await runCopilotIsolatedCompletion(params, async () => {
        const pool = await getPool();
        return pool;
      });
    });
  }

  return {
    id: options?.id ?? "copilot",
    label: options?.label ?? "GitHub Copilot agent runtime",
    autoSelection: { providerIds: [] },
    conversationToolPolicySupport: "exact",
    runtimeArtifact: {
      async validate(binding) {
        const { validateCopilotRuntimeArtifact } = await import("./src/runtime-artifact.js");
        return await validateCopilotRuntimeArtifact(binding);
      },
    },

    supports(ctx) {
      const requestedRuntime = String(ctx.requestedRuntime ?? "")
        .trim()
        .toLowerCase();
      if (requestedRuntime !== "copilot") {
        return { supported: false, reason: "copilot is opt-in only" };
      }
      const provider = ctx.provider.trim().toLowerCase();
      if (!provider) {
        return { supported: false, reason: "provider is required" };
      }
      if (COPILOT_PROVIDER_IDS.has(provider)) {
        return { supported: true, priority: 100 };
      }
      const providerOwnerPluginIds = ctx.providerOwnerPluginIds;
      if (
        ctx.providerOwnerStatus !== "unowned" ||
        !providerOwnerPluginIds ||
        providerOwnerPluginIds.length > 0
      ) {
        return {
          supported: false,
          reason: `provider is not one of: ${[...COPILOT_PROVIDER_IDS].toSorted().join(", ")}`,
        };
      }
      if (
        !supportsCopilotByokProviderShape({
          api: ctx.modelProvider?.api,
          baseUrl: ctx.modelProvider?.baseUrl,
          requestProxy: ctx.modelProvider?.request?.proxy,
          requestTls: ctx.modelProvider?.request?.tls,
          requestAllowPrivateNetwork: ctx.modelProvider?.request?.allowPrivateNetwork,
        })
      ) {
        return {
          supported: false,
          reason:
            "provider is not a supported Copilot BYOK model (requires supported api, baseUrl, and no request transport policy overrides)",
        };
      }
      return { supported: true, priority: 100 };
    },

    runAttempt: (params) => runHarnessAttempt(params, "attempt"),

    runIsolatedCompletionV2,

    runSideQuestion: (params) =>
      trackOperation(async () => {
        if (disposed) {
          throw new Error("[copilot] harness has been disposed; cannot answer side questions");
        }
        const { runCopilotSideQuestion } = await import("./src/side-question.js");
        return await runCopilotSideQuestion(params, getPool);
      }),

    modelCatalogProviderIds: [...COPILOT_PROVIDER_IDS],
    loadModelCatalog: (params) =>
      trackOperation(async () => {
        if (disposed) {
          throw new Error("[copilot] harness has been disposed; cannot discover models");
        }
        if (params.providerIds && !params.providerIds.includes("github-copilot")) {
          return [];
        }
        const { loadCopilotModelCatalog } = await import("./src/model-catalog.js");
        return await loadCopilotModelCatalog(params, await getPool(), options?.id ?? "copilot");
      }),

    finalizeSettledTurn: async ({ attempt, settledAttempt }) => {
      const tainted =
        attempt.isTurnTainted?.() === true || isActiveTurnTainted(settledAttempt.messagesSnapshot);
      const result = await runHarnessAttempt(
        { ...attempt, isTurnTainted: () => tainted },
        "settled-tool-finalization",
      );
      const final = projectSettledTurnFinalizationAttemptResult(result);
      return { ...final, assistant: withAssistantTurnTaint(final.assistant, tainted) };
    },

    reset: (params: AgentHarnessResetParams): Promise<void> =>
      trackOperation(async () => {
        if (disposed) {
          return;
        }
        const aurotroneSessionId = params.sessionId;
        if (!aurotroneSessionId) {
          return;
        }
        const { tracked, stored } = await bindingQueue.enqueue(aurotroneSessionId, async () => {
          const binding = await lookupStoredBinding(options?.sessionStore, aurotroneSessionId);
          resetBlockedStoredSessions.add(aurotroneSessionId);
          return { tracked: trackedSessions.get(aurotroneSessionId), stored: binding };
        });
        await abortDeferredCompactionCleanups(aurotroneSessionId);
        await bindingQueue.enqueue(aurotroneSessionId, async () => {
          const currentStored = await lookupStoredBinding(options?.sessionStore, aurotroneSessionId);
          const stillOwnsStoredSession =
            stored !== undefined && currentStored?.sdkSessionId === stored.sdkSessionId;
          if (stillOwnsStoredSession) {
            if (await deleteStoredBinding(options?.sessionStore, aurotroneSessionId)) {
              resetBlockedStoredSessions.delete(aurotroneSessionId);
            }
          } else {
            resetBlockedStoredSessions.delete(aurotroneSessionId);
          }
          if (
            tracked &&
            trackedSessions.get(aurotroneSessionId)?.sdkSessionId === tracked.sdkSessionId
          ) {
            trackedSessions.delete(aurotroneSessionId);
          }
        });
        if (!tracked) {
          return;
        }
        try {
          await tracked.client.deleteSession(tracked.sdkSessionId);
        } catch {}
      }),

    compact: (
      params: AgentHarnessCompactParams &
        Partial<Pick<AgentHarnessCompactParams<2>, "hostCapabilities">>,
    ): Promise<AgentHarnessCompactResult | undefined> =>
      trackOperation(async () => {
        if (disposed) {
          return undefined;
        }
        const hostCapabilities = params.hostCapabilities;
        if (
          hostCapabilities?.kind !== "agent-harness-host-capability" ||
          hostCapabilities.version !== 1 ||
          typeof hostCapabilities.assertActive !== "function" ||
          typeof hostCapabilities.retainSourceAuthority !== "function"
        ) {
          throw new Error(
            "This host did not provide compaction source authority. Update Aurotrone before compacting this session.",
          );
        }
        hostCapabilities.assertActive();
        const aurotroneSessionId = params.sessionId;
        if (!aurotroneSessionId) {
          return {
            ok: false,
            compacted: false,
            reason: "missing-required-params",
          };
        }
        if (
          await bindingQueue.enqueue(aurotroneSessionId, () =>
            hasPendingDeferredCompactionCleanup(aurotroneSessionId),
          )
        ) {
          return failedCompaction("background-compaction-pending");
        }
        const tracked = trackedSessions.get(aurotroneSessionId);
        const currentCompactKey = computeCompactRequestKey(params);
        const { resolvePoolAcquire } = await import("./src/attempt.js");
        let resolvedPoolAcquire: ReturnType<typeof resolvePoolAcquire> | undefined;
        try {
          resolvedPoolAcquire = resolvePoolAcquire(params as never);
        } catch (error) {
          if (isCopilotByokUnsupportedProviderError(error)) {
            return failedCompaction("missing_thread_binding");
          }
          throw error;
        }
        const currentAuth = sessionAuthFields(resolvedPoolAcquire.auth);
        const compatibleTracked =
          tracked?.compactKey === currentCompactKey && sessionAuthMatches(tracked, currentAuth)
            ? tracked
            : undefined;
        if (!compatibleTracked) {
          return failedCompaction("missing_thread_binding");
        }
        const poolAcquire = {
          key: compatibleTracked.poolKey,
          options: compatibleTracked.clientOptions,
        };
        let compactResult: CopilotHistoryCompactResult;
        let handle: PooledClient | undefined;
        let pool: CopilotClientPool | undefined;
        let activeSdkSession: CopilotHistoryCompactSession | undefined;
        let cleanupByokProxy: (() => Promise<void>) | undefined;
        const hookContext = buildCopilotCompactionHookContext(params);
        try {
          throwIfAborted(params.abortSignal);
          pool = await getPool();
          handle = await pool.acquire(poolAcquire.key, poolAcquire.options);
          const client = handle.client;
          const byokProxy = await createCopilotByokProxy(resolvedPoolAcquire.provider);
          cleanupByokProxy = byokProxy?.close;
          const trackedConfig = compatibleTracked.sessionConfig;
          const sessionConfig = byokProxy?.provider.provider
            ? {
                ...trackedConfig,
                inference: { ...trackedConfig.inference, providers: [byokProxy.provider.provider] },
              }
            : trackedConfig;
          await runAgentHarnessBeforeCompactionHook({
            sessionFile: params.sessionFile,
            ctx: hookContext,
          });
          hostCapabilities.assertActive();
          compactResult = await compactWithSafetyTimeout(
            (abortSignal) =>
              compactTrackedSdkSession({
                abortSignal,
                assertCurrent: hostCapabilities.assertActive,
                client,
                customInstructions: params.customInstructions,
                gitHubToken:
                  compatibleTracked?.clientOptions.gitHubToken ??
                  (resolvedPoolAcquire?.auth.authMode === "gitHubToken"
                    ? resolvedPoolAcquire.auth.gitHubToken
                    : undefined),
                onSession: (session) => {
                  activeSdkSession = session;
                },
                sessionConfig,
                sdkSessionId: compatibleTracked.sdkSessionId,
              }),
            resolveCompactionTimeoutMs(
              (params as { config?: Parameters<typeof resolveCompactionTimeoutMs>[0] }).config,
            ),
            {
              abortSignal: params.abortSignal,
              onCancel: () =>
                void activeSdkSession?.rpc.history.abortManualCompaction().catch(() => undefined),
            },
          );
        } catch (err) {
          const rawError = err instanceof Error ? err.message : String(err);
          if (isStaleSdkSessionError(err)) {
            await bindingQueue.enqueue(aurotroneSessionId, async () => {
              if (
                trackedSessions.get(aurotroneSessionId)?.sdkSessionId ===
                compatibleTracked.sdkSessionId
              ) {
                await deleteStoredBinding(options?.sessionStore, aurotroneSessionId);
                trackedSessions.delete(aurotroneSessionId);
              }
            });
            return failedCompaction("stale_thread_binding", rawError);
          }
          return failedCompaction("copilot-sdk-history-compact-failed", rawError);
        } finally {
          await cleanupByokProxy?.();
          if (pool && handle) {
            try {
              await pool.release(handle);
            } catch {}
          }
        }
        if (!compactResult.success) {
          return failedCompaction("copilot-sdk-history-compact-failed");
        }
        const compacted = compactResult.tokensRemoved > 0 || compactResult.messagesRemoved > 0;
        if (compacted) {
          await runAgentHarnessAfterCompactionHook({
            sessionFile: params.sessionFile,
            compactedCount: compactResult.messagesRemoved,
            ctx: hookContext,
          });
        }
        return {
          ok: true,
          compacted,
          reason: compacted ? "copilot-sdk-history-compacted" : "already under target",
          ...(compacted
            ? {
                result: {
                  summary: compactResult.summaryContent ?? "",
                  firstKeptEntryId: "",
                  tokensBefore:
                    params.currentTokenCount ??
                    (compactResult.contextWindow?.currentTokens ?? 0) + compactResult.tokensRemoved,
                  tokensAfter: compactResult.contextWindow?.currentTokens,
                  details: compactResult,
                  sessionId: params.sessionId,
                  sessionFile: params.sessionFile,
                },
              }
            : {}),
        };
      }),

    async dispose() {
      if (disposePromise) {
        return disposePromise;
      }
      disposed = true;
      disposePromise = (async () => {
        if (inFlight.size > 0) {
          await Promise.allSettled(inFlight);
        }
        const cleanupSessionIds = [...deferredCompactionCleanups.keys()];
        for (const sessionId of cleanupSessionIds) {
          await abortDeferredCompactionCleanups(sessionId);
        }
        trackedSessions.clear();
        resetBlockedStoredSessions.clear();
        if (createdPool) {
          const errors = await createdPool.dispose();
          if (errors.length > 0) {
            throw new AggregateError(errors, "[copilot] pool disposal errors");
          }
        }
      })();
      return disposePromise;
    },
  };
}
