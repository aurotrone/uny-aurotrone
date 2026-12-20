import { parseProviderModelRef } from "@aurotrone/model-catalog-core/model-catalog-refs";
import type { AurotroneConfig } from "../config/types.aurotrone.js";
import { listAgentEntries, resolveAgentConfig } from "./agent-scope-config.js";

export function resolveDecisionModelSetting(config: AurotroneConfig, agentId?: string) {
  const value =
    (agentId ? resolveAgentConfig(config, agentId)?.decisionModel : undefined) ??
    config.agents?.defaults?.decisionModel;
  return value ? (parseProviderModelRef(value) ?? undefined) : undefined;
}

export function getConfiguredDecisionProviderIds(config: AurotroneConfig): string[] {
  const refs = [
    config.agents?.defaults?.decisionModel,
    ...listAgentEntries(config).map((entry) => entry.decisionModel),
  ];
  return [
    ...new Set(
      refs.flatMap((ref) => {
        const selection = ref ? parseProviderModelRef(ref) : null;
        return selection ? [selection.provider] : [];
      }),
    ),
  ];
}
