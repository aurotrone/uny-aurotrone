import type { AurotroneConfig } from "../../config/types.aurotrone.js";
import { buildAgentSessionKey, type RoutePeer } from "../../routing/resolve-route.js";

export function buildOutboundBaseSessionKey(params: {
  cfg: AurotroneConfig;
  agentId: string;
  channel: string;
  accountId?: string | null;
  peer: RoutePeer;
}): string {
  const { cfg, ...route } = params;
  return buildAgentSessionKey({
    ...route,
    mainKey: cfg.session?.mainKey,
    dmScope: cfg.session?.dmScope ?? "main",
    groupScope: cfg.session?.groupScope ?? "per-group",
    identityLinks: cfg.session?.identityLinks,
  });
}
