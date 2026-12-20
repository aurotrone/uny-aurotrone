import type { AurotroneConfig } from "../../config/types.aurotrone.js";
import { normalizeAccountId } from "../../routing/session-key.js";

const MB = 1024 * 1024;

export function resolveChannelMediaMaxBytes(params: {
  cfg: AurotroneConfig;
  resolveChannelLimitMb: (params: { cfg: AurotroneConfig; accountId: string }) => number | undefined;
  accountId?: string | null;
}): number | undefined {
  const accountId = normalizeAccountId(params.accountId);
  const channelLimit = params.resolveChannelLimitMb({
    cfg: params.cfg,
    accountId,
  });
  const limitMb = channelLimit || params.cfg.agents?.defaults?.mediaMaxMb;
  return limitMb ? Math.floor(limitMb * MB) : undefined;
}
