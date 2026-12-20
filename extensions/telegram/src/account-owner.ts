import type { AurotroneConfig } from "aurotrone/plugin-sdk/config-contracts";
import { resolveAgentRoute } from "aurotrone/plugin-sdk/routing";

export function resolveTelegramAccountOwnerAgentId(params: {
  cfg: AurotroneConfig;
  accountId?: string | null;
}): string {
  const { cfg, accountId } = params;
  return resolveAgentRoute({ cfg, channel: "telegram", accountId }).agentId;
}
