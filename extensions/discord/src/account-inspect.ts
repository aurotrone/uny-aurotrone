import { DEFAULT_ACCOUNT_ID } from "aurotrone/plugin-sdk/account-id";
import type { AurotroneConfig } from "aurotrone/plugin-sdk/config-contracts";
import { normalizeSecretInputString } from "aurotrone/plugin-sdk/secret-input";
import { resolveDiscordAccountAvailability } from "./account-token-inspect.js";
import {
  listDiscordAccountIds,
  inspectDiscordAccountConfig,
  type ResolvedDiscordAccount,
} from "./accounts.js";

export type InspectedDiscordAccount = ResolvedDiscordAccount & {
  configured: boolean;
  stateReason?: string;
};

function inspectDiscordAccountPrimary(params: {
  cfg: AurotroneConfig;
  accountId?: string | null;
  envToken?: string | null;
}): InspectedDiscordAccount {
  return inspectDiscordAccountConfig(params, {
    includeName: true,
    resolveFallbackToken: (accountId) => {
      const allowEnv = accountId === DEFAULT_ACCOUNT_ID;
      const envToken = allowEnv
        ? normalizeSecretInputString(params.envToken ?? process.env.DISCORD_BOT_TOKEN)
        : undefined;
      return {
        token: envToken?.replace(/^Bot\s+/i, "") ?? "",
        source: envToken ? ("env" as const) : ("none" as const),
      };
    },
  });
}

export function inspectDiscordAccount(
  params: Parameters<typeof inspectDiscordAccountPrimary>[0],
): InspectedDiscordAccount {
  const account = inspectDiscordAccountPrimary(params);
  return {
    ...account,
    ...resolveDiscordAccountAvailability({
      account,
      resolveAccounts: () =>
        listDiscordAccountIds(params.cfg).map((accountId) =>
          inspectDiscordAccountPrimary({ ...params, accountId }),
        ),
    }),
  };
}
