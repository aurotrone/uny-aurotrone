import { randomUUID } from "node:crypto";
import { asOptionalRecord } from "@aurotrone/normalization-core/record-coerce";
import { tryResolveAmbientOwnerAgentId } from "../agents/agent-scope-config.js";
import { resolveDefaultModelForAgent } from "../agents/model-selection.js";
import { cloneEnvWithPlatformSemantics } from "../config/config-env-vars.js";
import { resolveAgentMainSessionKey } from "../config/sessions/main-session.js";
import type { AurotroneConfig } from "../config/types.aurotrone.js";
import { createSubsystemLogger } from "../logging/subsystem.js";
import { resolveBundledProviderPolicySurface } from "../plugins/provider-public-artifacts.js";
import { normalizeAgentId } from "../routing/session-key.js";
import type { AgentDeletionRecoveryHoldPredicate } from "../state/agent-deletion-journal-recovery.kernel.js";
import type { AurotroneStateDatabaseOptions } from "../state/aurotrone-state-db.js";
import { captureAurotroneStateWorkerContext } from "../state/aurotrone-state-worker-context.js";
import { runAurotroneStateWorkerOperation } from "../state/aurotrone-state-worker-store.js";
import { readDefaultProactiveJobReceiptsByKeyAsync } from "./proactive-job-receipt.js";
import { computeJobNextRunAtMs } from "./service/jobs-scheduling.js";
import { runCronRuntimeMutation } from "./service/runtime-mutation.js";
import { noteCronJobsStoreCommit, publishCronJobsStoreMutation } from "./store.js";
import { resolveCronStoreSelectionAsync } from "./store/paths.js";
import type { CronStoredJob } from "./types.js";

export const DEFAULT_PROACTIVE_PROMPT =
  "Review your automation scratch checklist and relevant session context. Do not infer or repeat old tasks from prior conversations. Take useful action only when needed. Use NO_REPLY when there is nothing to tell the user.";

export function createDefaultProactiveJob(
  cfg: AurotroneConfig,
  agentId: string,
  nowMs: number,
  cadenceMs = 30 * 60 * 1000,
  { enabled } = { enabled: true },
): CronStoredJob {
  const owner = normalizeAgentId(agentId);
  const sessionKey =
    cfg.session?.scope === "global"
      ? "global"
      : resolveAgentMainSessionKey({ cfg, agentId: owner });
  const job: CronStoredJob = {
    id: randomUUID(),
    agentId: owner,
    name: `Proactive check (${owner})`,
    enabled,
    createdAtMs: nowMs,
    updatedAtMs: nowMs,
    schedule: { kind: "every", everyMs: cadenceMs, anchorMs: nowMs },
    sessionTarget: `session:${sessionKey}`,
    sessionKey,
    wakeMode: "now",
    idleOnly: true,
    payload: { kind: "agentTurn", message: DEFAULT_PROACTIVE_PROMPT, skipIfScratchEmpty: true },
    delivery: { mode: "announce", target: "owner" },
    state: {},
  };
  job.state.nextRunAtMs = computeJobNextRunAtMs(job, nowMs);
  return job;
}

export function resolveDefaultProactiveCadenceMs(
  cfg: AurotroneConfig,
  agentId: string,
  env: NodeJS.ProcessEnv = process.env,
): number | undefined {
  const provider = resolveDefaultModelForAgent({ cfg, agentId })?.provider;
  if (!provider) {
    return undefined;
  }
  return resolveBundledProviderPolicySurface(provider)?.resolveProactiveCadenceMs?.({
    provider,
    config: cfg,
    env,
  });
}

export async function provisionDefaultProactiveJob(
  cfg: AurotroneConfig,
  agentId: string,
  options: Pick<AurotroneStateDatabaseOptions, "path" | "env"> & {
    cadenceMs?: number;
    commitGuard?: () => void;
    recoveryHoldPredicate?: AgentDeletionRecoveryHoldPredicate;
  } = {},
): Promise<CronStoredJob | undefined> {
  const owner = normalizeAgentId(agentId);
  if (owner !== tryResolveAmbientOwnerAgentId(cfg)) {
    return undefined;
  }
  const recoveryHoldPredicate = structuredClone(options.recoveryHoldPredicate);
  const env = cloneEnvWithPlatformSemantics(options.env ?? process.env);
  const context = captureAurotroneStateWorkerContext(options);
  const assertCurrent = () => {
    context.admission.assertCurrent();
    options.commitGuard?.();
  };
  assertCurrent();
  const configuredStore = asOptionalRecord(cfg.cron)?.store;
  const storePath = typeof configuredStore === "string" ? configuredStore : undefined;
  await runAurotroneStateWorkerOperation(context, async () => assertCurrent(), { assertCurrent });
  const selection = await resolveCronStoreSelectionAsync(storePath, env, context);
  assertCurrent();
  if (selection.status === "unresolved") {
    createSubsystemLogger("cron").warn(selection.message);
    return undefined;
  }
  const previous = (
    await readDefaultProactiveJobReceiptsByKeyAsync(selection.storeKey, [owner], options, {
      context,
      current: true,
    })
  )[owner];
  assertCurrent();
  const nowMs = Date.now();
  const cadenceMs =
    options.cadenceMs ??
    (previous ? undefined : resolveDefaultProactiveCadenceMs(cfg, owner, options.env));
  const planned = createDefaultProactiveJob(cfg, owner, nowMs, cadenceMs, { enabled: false });
  let job: CronStoredJob | undefined;
  await runCronRuntimeMutation({
    context,
    type: "cron.provisionDefaultProactive",
    input: {
      storeKey: selection.storeKey,
      agentId: owner,
      planned,
      recoveryHoldPredicate,
    },
    assertCurrent,
    snapshot: {},
    onSettled: (outcome) => {
      if (outcome === "unknown") {
        noteCronJobsStoreCommit();
      }
    },
    publish: (outcome) => {
      if (outcome.created) {
        publishCronJobsStoreMutation(outcome.storeKey);
      }
      job = outcome.job;
    },
  });
  return job;
}
