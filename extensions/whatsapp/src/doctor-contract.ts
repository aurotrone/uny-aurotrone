import fs from "node:fs";
import path from "node:path";
import { normalizeOptionalAccountId } from "aurotrone/plugin-sdk/account-core";
import type {
  ChannelDoctorConfigMutation,
  ChannelDoctorLegacyConfigRule,
} from "aurotrone/plugin-sdk/channel-contract";
import type { AurotroneConfig } from "aurotrone/plugin-sdk/config-contracts";
import {
  asObjectRecord,
  defineChannelAliasMigration,
  hasLegacyAccountStreamingAliases,
} from "aurotrone/plugin-sdk/runtime-doctor-migrations";
import { resolveOAuthDir } from "aurotrone/plugin-sdk/state-paths";
import { listWhatsAppAccountIds, resolveDefaultWhatsAppAccountId } from "./account-ids.js";
import { isWhatsAppBaileysAuthFileName } from "./creds-files.js";
import { normalizeCompatibilityConfig as normalizeAckReactionConfig } from "./doctor.js";

const streamingAliasMigration = defineChannelAliasMigration({
  channelId: "whatsapp",
  streaming: { defaultMode: "partial", deliveryOnly: true },
  accountStreamingInheritsDefaultAccount: true,
});

const hasAckReaction = (value: unknown): boolean =>
  Boolean(asObjectRecord(asObjectRecord(value)?.ackReaction));

const legacyDefaultPolicyKeys = new Set(["dmPolicy", "allowFrom", "groupPolicy", "groupAllowFrom"]);

function hasPossibleLeftoverDefault(cfg: AurotroneConfig): boolean {
  const channel = asObjectRecord(cfg.channels?.whatsapp);
  const accounts = asObjectRecord(channel?.accounts);
  const fallback = asObjectRecord(accounts?.default);
  if (
    !channel ||
    !accounts ||
    !fallback ||
    channel.authDir !== undefined ||
    (typeof channel.defaultAccount === "string" &&
      channel.defaultAccount.trim().toLowerCase() === "default") ||
    Object.keys(accounts).length < 2
  ) {
    return false;
  }
  const keys = Object.keys(fallback);
  if (
    keys.length === 0 ||
    keys.some((key) => !legacyDefaultPolicyKeys.has(key)) ||
    Object.values(accounts).some((account) => !asObjectRecord(account)) ||
    cfg.bindings?.some(
      (binding) =>
        binding.match.channel.trim().toLowerCase() === "whatsapp" &&
        binding.match.accountId?.trim().toLowerCase() === "default",
    )
  ) {
    return false;
  }
  const oauthDir = resolveOAuthDir();
  for (const dir of [oauthDir, path.join(oauthDir, "whatsapp", "default")]) {
    try {
      if (fs.readdirSync(dir).some(isWhatsAppBaileysAuthFileName)) {
        return false;
      }
    } catch (error) {
      if (asObjectRecord(error)?.code !== "ENOENT") {
        return false;
      }
    }
  }
  return true;
}

function collectDefaultAccountWarnings(cfg: AurotroneConfig): string[] {
  if (!hasPossibleLeftoverDefault(cfg)) {
    return [];
  }
  const namedAccountId = listWhatsAppAccountIds(cfg).find(
    (id) => id !== "default" && normalizeOptionalAccountId(id) === id,
  );
  if (!namedAccountId) {
    return [];
  }
  const currentAccountId = resolveDefaultWhatsAppAccountId(cfg);
  const suggestedAccountId = currentAccountId === "default" ? namedAccountId : currentAccountId;
  return [
    `channels.whatsapp.accounts.default contains only shared policy and has no detected credentials. It may be a leftover of an earlier Doctor migration or an intentional account awaiting login. Unqualified WhatsApp operations currently select "${currentAccountId}". Doctor left all accounts and routing unchanged. To select a named account while keeping all accounts and shared policy, run \`aurotrone config set channels.whatsapp.defaultAccount '${JSON.stringify(suggestedAccountId)}' --strict-json\`. Only if "default" is unwanted, preserve any shared policy you still need, then run \`aurotrone channels remove --channel whatsapp --account default --delete\`.`,
  ];
}

export const legacyConfigRules: ChannelDoctorLegacyConfigRule[] = [
  ...streamingAliasMigration.legacyConfigRules,
  {
    path: ["channels", "whatsapp", "ackReaction"],
    message:
      'channels.whatsapp.ackReaction moved to global message acknowledgement settings. Run "aurotrone doctor --fix".',
  },
  {
    path: ["channels", "whatsapp", "accounts"],
    message:
      'channels.whatsapp.accounts.<id>.ackReaction moved to global message acknowledgement settings. Run "aurotrone doctor --fix".',
    match: (value) => hasLegacyAccountStreamingAliases(value, hasAckReaction),
  },
];

export function normalizeCompatibilityConfig({
  cfg,
}: {
  cfg: AurotroneConfig;
}): ChannelDoctorConfigMutation {
  const ackReaction = normalizeAckReactionConfig({ cfg });
  const normalized = streamingAliasMigration.normalizeChannelConfig({
    cfg: ackReaction.config,
    changes: ackReaction.changes,
  });
  const warnings = collectDefaultAccountWarnings(normalized.config);
  return { ...normalized, ...(warnings.length ? { warnings } : {}) };
}
