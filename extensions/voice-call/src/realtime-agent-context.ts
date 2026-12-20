import type { AurotroneConfig } from "aurotrone/plugin-sdk/config-contracts";
import { resolveRealtimeVoiceAgentContextInstructions } from "aurotrone/plugin-sdk/realtime-bootstrap-context";
import { buildRealtimeVoiceAgentConsultPolicyInstructions } from "aurotrone/plugin-sdk/realtime-voice";
import type { VoiceCallConfig } from "./config.js";

export async function buildRealtimeVoiceInstructions(params: {
  baseInstructions: string;
  config: VoiceCallConfig;
  coreConfig: AurotroneConfig;
  agentId: string;
  warn?: (message: string) => void;
}): Promise<string> {
  const { config } = params;
  const contextConfig = config.realtime.agentContext;
  const sections = [
    params.baseInstructions,
    buildRealtimeVoiceAgentConsultPolicyInstructions(config.realtime),
  ];
  sections.push(
    await resolveRealtimeVoiceAgentContextInstructions({
      config: params.coreConfig,
      agentId: params.agentId,
      files:
        contextConfig.enabled && contextConfig.includeWorkspaceFiles ? contextConfig.files : [],
      includeIdentity: contextConfig.enabled && contextConfig.includeIdentity,
      maxChars: contextConfig.maxChars,
      warn: params.warn,
    }),
  );
  return sections.filter(Boolean).join("\n\n");
}
