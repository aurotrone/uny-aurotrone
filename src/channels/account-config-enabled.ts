import { asOptionalRecord } from "@aurotrone/normalization-core/record-coerce";
import type { AurotroneConfig } from "../config/types.aurotrone.js";
import { resolveChannelAccountEntry } from "../routing/account-lookup.js";
import { isAccountEnabled } from "../shared/account-enabled.js";

export function channelDisabledReason(cfg: AurotroneConfig, channel: string): string | undefined {
  return isAccountEnabled(cfg.channels?.[channel])
    ? undefined
    : `Channel ${channel} is disabled. Choose an enabled channel or ask the operator to enable this one.`;
}

export function assertChannelEnabled(cfg: AurotroneConfig, channel: string): void {
  const reason = channelDisabledReason(cfg, channel);
  if (reason) {
    throw new Error(reason);
  }
}

export function isChannelAccountExplicitlyDisabled(params: {
  cfg: AurotroneConfig;
  channel: string;
  accountId: string;
}): boolean {
  const channel = asOptionalRecord(params.cfg.channels?.[params.channel]);
  const account = asOptionalRecord(
    resolveChannelAccountEntry(
      asOptionalRecord(channel?.accounts),
      params.accountId,
      params.channel,
    ),
  );
  return channel?.enabled === false || account?.enabled === false;
}
