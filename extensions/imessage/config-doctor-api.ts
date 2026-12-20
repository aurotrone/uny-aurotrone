import type {
  ChannelDoctorConfigMutation,
  ChannelDoctorLegacyConfigRule,
} from "aurotrone/plugin-sdk/channel-contract";
import type { AurotroneConfig } from "aurotrone/plugin-sdk/config-contracts";
import {
  defineChannelAliasMigration,
  normalizeChannelConfigEntries,
} from "aurotrone/plugin-sdk/runtime-doctor-migrations";
import { isRecord } from "aurotrone/plugin-sdk/string-coerce-runtime";

function isEnabledCatchup(value: unknown): boolean {
  return isRecord(value) && value.enabled === true;
}

function imessageEntryHasRetiredCatchup(entry: unknown): boolean {
  if (!isRecord(entry)) {
    return false;
  }
  if (Object.hasOwn(entry, "catchup") && !isEnabledCatchup(entry.catchup)) {
    return true;
  }
  const accounts = entry.accounts;
  if (!isRecord(accounts)) {
    return false;
  }
  return Object.values(accounts).some(
    (account) =>
      isRecord(account) && Object.hasOwn(account, "catchup") && !isEnabledCatchup(account.catchup),
  );
}

const streamingAliasMigration = defineChannelAliasMigration({
  channelId: "imessage",
  streaming: { defaultMode: "partial", deliveryOnly: true },
});

export const legacyConfigRules: ChannelDoctorLegacyConfigRule[] = [
  {
    path: ["channels", "imessage"],
    message:
      "disabled channels.imessage.catchup config is retired; iMessage now recovers via always-on inbound dedupe and a stale-backlog age fence. " +
      'Run "aurotrone doctor --fix" to remove disabled catchup blocks.',
    match: (value) => imessageEntryHasRetiredCatchup(value),
  },
  ...streamingAliasMigration.legacyConfigRules,
];

export function normalizeCompatibilityConfig({
  cfg,
}: {
  cfg: AurotroneConfig;
}): ChannelDoctorConfigMutation {
  const catchup = normalizeChannelConfigEntries({
    cfg,
    channelId: "imessage",
    normalizeEntry: ({ entry, pathPrefix, changes }) => {
      if (!Object.hasOwn(entry, "catchup") || isEnabledCatchup(entry.catchup)) {
        return { entry, changed: false };
      }
      const next = { ...entry };
      delete next.catchup;
      changes.push(`Removed disabled retired ${pathPrefix}.catchup.`);
      return { entry: next, changed: true };
    },
  });
  return streamingAliasMigration.normalizeChannelConfig({
    cfg: catchup.config,
    changes: catchup.changes,
  });
}
