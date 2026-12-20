import path from "node:path";
import { normalizeAgentIdStrict } from "@aurotrone/normalization-core/agent-id";
import type { AurotroneConfig } from "../config/types.aurotrone.js";
import { readConfigMachineStateAsync } from "./config-machine-state-async.js";
import { updateConfigMachineState } from "./config-machine-state-write.js";
import { readConfigMachineState } from "./config-machine-state.js";
import {
  localOnboardingStateKey,
  normalizeLocalOnboardingState,
  type LocalOnboardingState,
} from "./local-onboarding-state-shared.js";
import type { AurotroneStateDatabaseOptions } from "./aurotrone-state-db.js";
import { captureAurotroneStateWorkerContext } from "./aurotrone-state-worker-context.js";
import { runAurotroneStateWorkerOperation } from "./aurotrone-state-worker-store.js";

export type { LocalOnboardingState } from "./local-onboarding-state-shared.js";

export function readLocalOnboardingState(
  configPath: string,
  database: AurotroneStateDatabaseOptions = {},
): LocalOnboardingState | undefined {
  return normalizeLocalOnboardingState(
    readConfigMachineState(localOnboardingStateKey(configPath), database),
    configPath,
  );
}

export function readLocalOnboardingStateForConfig(
  configPath: string,
  config: Pick<AurotroneConfig, "wizard">,
  database: AurotroneStateDatabaseOptions = {},
): LocalOnboardingState | undefined {
  const securityAcknowledgedAt = config.wizard?.securityAcknowledgedAt?.trim();
  if (!securityAcknowledgedAt) {
    return undefined;
  }
  const state = readLocalOnboardingState(configPath, database);
  return state?.securityAcknowledgedAt === securityAcknowledgedAt ? state : undefined;
}

export function beginLocalOnboarding(params: {
  configPath: string;
  workspace: string;
  teamCoordinatorId?: string;
  securityAcknowledgedAt: string;
  replace?: boolean;
  expectedRunId?: string;
  runId: string;
  nowMs?: number;
  database?: AurotroneStateDatabaseOptions;
}): LocalOnboardingState {
  const securityAcknowledgedAt = params.securityAcknowledgedAt.trim();
  if (!securityAcknowledgedAt) {
    throw new Error("Local onboarding requires its persisted security acknowledgement.");
  }
  const coordinator =
    params.teamCoordinatorId === undefined
      ? undefined
      : normalizeAgentIdStrict(params.teamCoordinatorId);
  if (coordinator && !coordinator.ok) {
    throw new Error("Local onboarding requires a valid team coordinator id.");
  }
  const pending: LocalOnboardingState = {
    version: 1,
    status: "pending",
    runId: params.runId,
    configPath: path.resolve(params.configPath),
    workspace: path.resolve(params.workspace),
    ...(coordinator?.ok ? { teamCoordinatorId: coordinator.value } : {}),
    securityAcknowledgedAt,
    startedAtMs: params.nowMs ?? Date.now(),
  };
  return updateConfigMachineState<LocalOnboardingState>(
    localOnboardingStateKey(params.configPath),
    (value) => {
      const current = normalizeLocalOnboardingState(value, params.configPath);
      if (current && (!params.replace || current.runId !== params.expectedRunId)) {
        return current;
      }
      return pending;
    },
    params.database,
  );
}

export async function readLocalOnboardingStateForConfigAsync(
  configPath: string,
  config: Pick<AurotroneConfig, "wizard">,
  database: AurotroneStateDatabaseOptions = {},
): Promise<LocalOnboardingState | undefined> {
  const securityAcknowledgedAt = config.wizard?.securityAcknowledgedAt?.trim();
  if (!securityAcknowledgedAt) {
    return undefined;
  }
  const state = normalizeLocalOnboardingState(
    await readConfigMachineStateAsync(localOnboardingStateKey(configPath), database),
    configPath,
  );
  return state?.securityAcknowledgedAt === securityAcknowledgedAt ? state : undefined;
}

export async function completeLocalOnboarding(params: {
  configPath: string;
  runId: string;
  nowMs?: number;
}): Promise<boolean> {
  const context = captureAurotroneStateWorkerContext();
  return (
    (await runAurotroneStateWorkerOperation(
      context,
      (scope) => scope.execute({ type: "localOnboarding.complete", input: params }),
      { existingOnly: true },
    )) ?? false
  );
}
