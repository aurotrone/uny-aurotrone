import { resolveDefaultModelForAgent } from "aurotrone/plugin-sdk/agent-runtime";
import type { AurotroneConfig } from "aurotrone/plugin-sdk/config-contracts";
import type { AurotronePluginApi } from "../api.js";
import type { VoiceCallConfig } from "./config.js";

export function resolveVoiceResponseModel(params: {
  cfg: AurotroneConfig;
  agentId: string;
  voiceConfig: VoiceCallConfig;
  agentRuntime: AurotronePluginApi["runtime"]["agent"];
}): {
  provider: string;
  model: string;
} {
  const modelRef = params.voiceConfig.responseModel;
  if (!modelRef) {
    const configured = resolveDefaultModelForAgent({ cfg: params.cfg, agentId: params.agentId });
    if (!configured) {
      throw new Error(
        "No model configured for voice responses. Choose a model in Settings → Models or set the voice-call responseModel.",
      );
    }
    return { provider: configured.provider, model: configured.model };
  }
  const slashIndex = modelRef.indexOf("/");

  return {
    provider:
      slashIndex === -1 ? params.agentRuntime.defaults.provider : modelRef.slice(0, slashIndex),
    model: slashIndex === -1 ? modelRef : modelRef.slice(slashIndex + 1),
  };
}
