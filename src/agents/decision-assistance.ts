import type { AurotroneConfig } from "../config/types.aurotrone.js";
import { resolveDecisionModelSetting } from "./decision-model-setting.js";

export function isDecisionAssistanceEligible(config: AurotroneConfig, agentId: string): boolean {
  return (
    config.agents?.defaults?.experimental?.decisionAssistance === true &&
    resolveDecisionModelSetting(config, agentId) !== undefined
  );
}
