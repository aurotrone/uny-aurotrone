import { resolveProviderIdForAuth } from "../../agents/provider-auth-aliases.js";
import type { AurotroneConfig } from "../../config/types.aurotrone.js";
import { updateChatRunProvider } from "../chat-abort.js";
import type { GatewayContextResolver } from "./types.js";

export function createAgentRunModelSelectionHandler(params: {
  runId: string;
  resolveGatewayContext?: GatewayContextResolver;
  cfg: AurotroneConfig;
  cfgForAgent?: AurotroneConfig;
  trustedInternalHandoff?: { provider: string; model: string };
}): (selection: { provider: string; model: string }) => void {
  return ({ provider, model }) => {
    if (params.trustedInternalHandoff) {
      params.trustedInternalHandoff.provider = provider.trim().toLowerCase();
      params.trustedInternalHandoff.model = model.trim();
    }
    updateChatRunProvider({
      runId: params.runId,
      resolveGatewayContext: params.resolveGatewayContext,
      providerId: provider,
      authProviderId: resolveProviderIdForAuth(provider, {
        config: params.cfgForAgent ?? params.cfg,
      }),
    });
  };
}
