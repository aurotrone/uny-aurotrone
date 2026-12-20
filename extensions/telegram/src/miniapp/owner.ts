import { resolveCommandOwnerEntries } from "aurotrone/plugin-sdk/channel-config-helpers";
import type { AurotroneConfig } from "aurotrone/plugin-sdk/config-contracts";
import { expandAllowFromWithAccessGroups } from "aurotrone/plugin-sdk/security-runtime";
import { mergeTelegramAccountConfig } from "../accounts.js";
import { isNumericTelegramSenderUserId, normalizeTelegramAllowFromEntry } from "../allow-from.js";

export async function isTelegramMiniAppOwner(params: {
  cfg: AurotroneConfig;
  accountId: string;
  userId: string;
}): Promise<boolean> {
  const userId = params.userId.trim();
  if (!isNumericTelegramSenderUserId(userId)) {
    return false;
  }
  const account = mergeTelegramAccountConfig(params.cfg, params.accountId);
  const allowFrom = [
    ...(account.allowFrom ?? []),
    ...resolveCommandOwnerEntries({ ...params, channelId: "telegram" }),
  ];
  const expanded = await expandAllowFromWithAccessGroups({
    cfg: params.cfg,
    channel: "telegram",
    accountId: params.accountId,
    allowFrom,
    senderId: userId,
    isSenderAllowed: (senderId, entries) =>
      entries.some((entry) => normalizeTelegramAllowFromEntry(entry) === senderId),
  });
  return expanded.some((entry) => normalizeTelegramAllowFromEntry(entry) === userId);
}
