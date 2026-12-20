import { resolveDefaultAgentId } from "aurotrone/plugin-sdk/agent-scope-runtime";
import type { AurotroneConfig } from "aurotrone/plugin-sdk/config-contracts";
import { normalizeAgentId } from "aurotrone/plugin-sdk/routing";
import type { VoiceCallConfig } from "./config.js";
import type { CallRecord } from "./types.js";

export function resolveVoiceCallAgentId(
  config: Pick<VoiceCallConfig, "agentId">,
  coreConfig: AurotroneConfig,
): string {
  return config.agentId
    ? normalizeAgentId(config.agentId)
    : resolveDefaultAgentId(coreConfig, {
        surface: "Voice Call",
        hint: "Set plugins.entries.voice-call.config.agentId to a configured agent ID.",
      });
}

export function resolveCallAgentId(call: Pick<CallRecord, "agentId">): string {
  if (!call.agentId?.trim()) {
    throw new Error(
      "Voice Call has no recorded agent owner. Start a new call and hang up any remaining call with your provider; saved history is unchanged.",
    );
  }
  return normalizeAgentId(call.agentId);
}
