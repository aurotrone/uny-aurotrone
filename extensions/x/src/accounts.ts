import { createAccountListHelpers, mergeAccountConfig } from "aurotrone/plugin-sdk/account-helpers";
import { normalizeAccountId } from "aurotrone/plugin-sdk/account-id";
import { resolveAccountKey } from "aurotrone/plugin-sdk/account-resolution";
import type { AurotroneConfig } from "aurotrone/plugin-sdk/config-contracts";
import { hasConfiguredSecretInput } from "aurotrone/plugin-sdk/secret-input";
import type { XAccountConfig } from "./config-schema.js";
import { resolveXCostLimits } from "./cost-limits.js";

const accounts = createAccountListHelpers<XAccountConfig>("x", {
  omitKeys: ["defaultAccount"],
  nestedObjectKeys: ["guests", "costLimits", "verifiedFromGitHub"],
  implicitDefaultAccount: { channelKeys: ["userId", "clientId", "refreshToken"] },
});
export const listXAccountIds = accounts.listAccountIds;
export const listXRuntimeAccountIds = (cfg: AurotroneConfig) => [
  ...new Set(listXAccountIds(cfg).map(normalizeAccountId)),
];
export const resolveDefaultXAccountId = accounts.resolveDefaultAccountId;
export function resolveXAccountKey(cfg: AurotroneConfig, accountId: string) {
  const id = normalizeAccountId(accountId);
  return resolveAccountKey(cfg.channels?.x?.accounts, id, undefined, undefined, { channelId: "x" });
}
export function resolveXAccount(cfg: AurotroneConfig, requested?: string | null) {
  const accountId = normalizeAccountId(requested ?? resolveDefaultXAccountId(cfg));
  const config = accounts.resolveAccountConfig(cfg, accountId);
  if (config.guests) {
    config.guests = mergeAccountConfig({
      channelConfig: cfg.channels?.x?.guests,
      accountConfig: config.guests,
      nestedObjectKeys: ["tools"],
    });
  }
  const enabled = cfg.channels?.x?.enabled !== false && config.enabled !== false;
  const configured = Boolean(
    config.userId &&
    config.username &&
    config.clientId &&
    hasConfiguredSecretInput(config.clientSecret) &&
    hasConfiguredSecretInput(config.refreshToken),
  );
  return {
    accountId,
    config,
    costLimits: resolveXCostLimits(config.costLimits),
    enabled,
    configured,
    userId: config.userId ?? "",
    username: config.username ?? "",
    name: config.name,
  };
}
export type ResolvedXAccount = ReturnType<typeof resolveXAccount>;
