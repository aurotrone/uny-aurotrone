import { defineChannelSetupContract } from "aurotrone/plugin-sdk/channel-setup";
import {
  createEnvPatchedAccountSetupAdapter,
  patchChannelConfigForAccount,
  promptResolvedAllowFrom,
  splitSetupEntries,
  createSetupTranslator,
  type ChannelSetupAdapter,
  type AurotroneConfig,
  type WizardPrompter,
} from "aurotrone/plugin-sdk/setup-runtime";
import { formatCliCommand, formatDocsLink } from "aurotrone/plugin-sdk/setup-tools";
import { resolveDefaultTelegramAccountId, resolveTelegramAccount } from "./accounts.js";
import { isNumericTelegramSenderUserId, normalizeTelegramAllowFromEntry } from "./allow-from.js";
import { namedAccountPromotionKeys, singleAccountKeysToMove } from "./setup-contract.js";

const t = createSetupTranslator();

const channel = "telegram" as const;

export function getTelegramTokenHelpLines(): string[] {
  return [
    t("wizard.telegram.tokenHelpOpenBotFather"),
    t("wizard.telegram.tokenHelpNewBot"),
    t("wizard.telegram.tokenHelpCopyToken"),
    t("wizard.telegram.tokenHelpWebApp", { url: "https://t.me/BotFather?startapp" }),
    t("wizard.telegram.tokenEnvTip"),
    t("wizard.channels.docs", { link: formatDocsLink("/channels/telegram") }),
    t("wizard.telegram.website", { url: "https://aurotrone.ai" }),
  ];
}

export function getTelegramUserIdHelpLines(): string[] {
  return [
    t("wizard.telegram.userIdHelpLogs", {
      command: formatCliCommand("aurotrone logs --follow"),
    }),
    t("wizard.telegram.userIdHelpGetUpdates"),
    t("wizard.telegram.userIdHelpThirdParty"),
    t("wizard.channels.docs", { link: formatDocsLink("/channels/telegram") }),
    t("wizard.telegram.website", { url: "https://aurotrone.ai" }),
  ];
}

export function parseTelegramAllowFromId(raw: string): string | null {
  const stripped = normalizeTelegramAllowFromEntry(raw);
  return isNumericTelegramSenderUserId(stripped) ? stripped : null;
}

export async function promptTelegramAllowFromForAccount(params: {
  cfg: AurotroneConfig;
  prompter: WizardPrompter;
  accountId?: string;
}) {
  const accountId = params.accountId ?? resolveDefaultTelegramAccountId(params.cfg);
  const resolved = resolveTelegramAccount({ cfg: params.cfg, accountId });
  await params.prompter.note(
    getTelegramUserIdHelpLines().join("\n"),
    t("wizard.telegram.userIdTitle"),
  );
  const unique = await promptResolvedAllowFrom({
    prompter: params.prompter,
    existing: resolved.config.allowFrom ?? [],
    message: t("wizard.telegram.allowFromPrompt"),
    placeholder: "123456789",
    label: t("wizard.telegram.allowlistTitle"),
    parseInputs: splitSetupEntries,
    parseId: parseTelegramAllowFromId,
    invalidWithoutTokenNote: t("wizard.telegram.allowFromInvalid"),
    resolveEntries: async ({ entries }) =>
      entries.map((input) => {
        const id = parseTelegramAllowFromId(input);
        return { input, resolved: Boolean(id), id };
      }),
  });
  return applyTelegramAllowFrom(params.cfg, accountId, unique);
}

export function applyTelegramAllowFrom(
  cfg: AurotroneConfig,
  accountId: string,
  allowFrom: string[],
) {
  return patchChannelConfigForAccount({
    cfg,
    channel,
    accountId,
    patch: { dmPolicy: "allowlist", allowFrom },
    setupSurface: telegramSetupAdapter,
  });
}

export const telegramSetupAdapter: ChannelSetupAdapter = {
  ...createEnvPatchedAccountSetupAdapter({
    channelKey: channel,
    defaultAccountOnlyEnvError: "TELEGRAM_BOT_TOKEN can only be used for the default account.",
    missingCredentialError: "Telegram requires token or --token-file (or --use-env).",
    hasCredentials: (input) => Boolean(input.token || input.tokenFile),
    buildPatch: (input) =>
      input.tokenFile
        ? { tokenFile: input.tokenFile }
        : input.token
          ? { botToken: input.token }
          : {},
  }),
  singleAccountKeysToMove,
  namedAccountPromotionKeys,
};

export const telegramSetupContract = defineChannelSetupContract({
  fields: {
    token: {
      kind: "string",
      sensitive: true,
      cli: { flags: "--token <token>", description: "Telegram bot token" },
    },
    tokenFile: {
      kind: "string",
      sensitive: true,
      cli: { flags: "--token-file <path>", description: "Telegram bot token file" },
    },
    useEnv: {
      kind: "boolean",
      cli: { flags: "--use-env", description: "Use TELEGRAM_BOT_TOKEN" },
      envVars: ["TELEGRAM_BOT_TOKEN"],
    },
  },
  legacyAdapter: telegramSetupAdapter,
});
