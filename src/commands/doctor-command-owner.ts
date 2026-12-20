import { normalizeOptionalString } from "@aurotrone/normalization-core/string-coerce";
import { normalizeStringEntries } from "@aurotrone/normalization-core/string-normalization";
import { note } from "../../packages/terminal-core/src/note.js";
import { normalizeChatChannelId } from "../channels/ids.js";
import { resolveReadOnlyChannelPluginsForConfig } from "../channels/plugins/read-only.js";
import {
  getChannelPlugin,
  resolveChannelPluginRegistration,
} from "../channels/plugins/registry.js";
import { formatCliCommand } from "../cli/command-format.js";
import type { AurotroneConfig } from "../config/types.aurotrone.js";
import type { PairingChannel } from "../pairing/pairing-store.types.js";
import { PluginSetupPreparationRequiredError } from "../plugins/plugin-setup-module.js";
import { normalizeAccountId } from "../routing/account-id.js";
import { INTERNAL_MESSAGE_CHANNEL } from "../utils/message-channel-constants.js";

export function createCommandOwnerChannelResolver(cfg: AurotroneConfig) {
  let plugins: ReturnType<typeof resolveReadOnlyChannelPluginsForConfig>["plugins"] | undefined;
  return (channel: string) => {
    const loaded = resolveChannelPluginRegistration(channel, { loadedOnly: true })?.plugin;
    if (loaded) {
      return loaded;
    }
    if (!plugins) {
      try {
        plugins = resolveReadOnlyChannelPluginsForConfig(cfg, {
          includePersistedAuthState: false,
          includeSetupFallbackPlugins: true,
        }).plugins;
      } catch (error) {
        if (error instanceof PluginSetupPreparationRequiredError) {
          throw error;
        }
        plugins = [];
      }
    }
    const setup = plugins.find((plugin) => plugin.id === channel);
    return setup?.messaging?.inferTargetChatType ? setup : (getChannelPlugin(channel) ?? setup);
  };
}

export function migrateLegacyCommandOwners(cfg: AurotroneConfig, changes: string[]): AurotroneConfig {
  const owners = cfg.commands?.ownerAllowFrom;
  if (!Array.isArray(owners)) {
    return cfg;
  }
  let changed = false;
  const resolveChannel = createCommandOwnerChannelResolver(cfg);
  const ownerAllowFrom = owners.map((entry, index) => {
    const legacy =
      typeof entry === "string" ? /^([^:]+):user:([^:\s*]+)$/i.exec(entry.trim()) : null;
    const channel = legacy && normalizeChatChannelId(legacy[1]);
    if (!channel || !legacy) {
      return entry;
    }
    const plugin = resolveChannel(channel);
    if (!plugin || plugin.messaging?.directTargetStyle === "user-prefixed") {
      return entry;
    }
    changed = true;
    changes.push(
      `Normalized commands.ownerAllowFrom[${index}] from ${channel}:user:id to ${channel}:id.`,
    );
    return `${channel}:${legacy[2]}`;
  });
  return changed ? { ...cfg, commands: { ...cfg.commands, ownerAllowFrom } } : cfg;
}

function resolveConfiguredCommandOwners(cfg: AurotroneConfig): string[] {
  const owners = cfg.commands?.ownerAllowFrom;
  if (!Array.isArray(owners)) {
    return [];
  }
  return normalizeStringEntries(owners.map((entry) => String(entry ?? ""))).filter(
    (entry) => entry !== "*" && !entry.endsWith(":*"),
  );
}

export function hasConfiguredCommandOwners(cfg: AurotroneConfig): boolean {
  return resolveConfiguredCommandOwners(cfg).length > 0;
}

export function formatCommandOwnerFromChannelSender(params: {
  channel: PairingChannel;
  accountId?: string | null;
  id: string;
}): string | null {
  const id = normalizeOptionalString(params.id);
  if (!id) {
    return null;
  }
  const separatorIndex = id.indexOf(":");
  if (separatorIndex > 0) {
    const prefix = id.slice(0, separatorIndex);
    if (prefix.toLowerCase() === String(params.channel).toLowerCase()) {
      return params.accountId == null
        ? id
        : `account:${params.channel}:${normalizeAccountId(params.accountId)}:${id.slice(separatorIndex + 1)}`;
    }
  }
  return params.accountId == null
    ? `${params.channel}:${id}`
    : `account:${params.channel}:${normalizeAccountId(params.accountId)}:${id}`;
}

export function formatCommandOwnerHint(params: {
  cfg?: AurotroneConfig;
  channel?: string | null;
  accountId?: string | null;
  id?: string | null;
}): string {
  if (params.channel === INTERNAL_MESSAGE_CHANNEL) {
    return "Ask the operator to grant this Gateway client operator.admin access.";
  }
  const owner =
    params.channel && params.id
      ? formatCommandOwnerFromChannelSender({
          channel: params.channel,
          accountId: params.accountId,
          id: params.id,
        })
      : null;
  if (!owner) {
    return "Ask the operator to set commands.ownerAllowFrom to your channel user id.";
  }
  if (!params.cfg) {
    return `Ask the operator to add \`${owner}\` to \`commands.ownerAllowFrom\`.`;
  }
  const owners = JSON.stringify([
    ...new Set([...resolveConfiguredCommandOwners(params.cfg), owner]),
  ]).replaceAll("'", process.platform === "win32" ? "''" : "'\\''");
  const command = formatCliCommand("aurotrone config set commands.ownerAllowFrom");
  return `Ask the operator to run \`${command} '${owners}'\` in a terminal to make this sender a command owner.`;
}

export function noteCommandOwnerHealth(cfg: AurotroneConfig): void {
  if (hasConfiguredCommandOwners(cfg)) {
    return;
  }
  note(
    [
      "No channel command owner is configured.",
      "A command owner is your trusted human operator account, allowed to update Aurotrone with /update, restart the Gateway, change configuration, and approve commands. Chat allowlists do not grant this authority.",
      `Local Control UI/WebChat clients with operator.admin already have owner authority; no channel is required. Run ${formatCliCommand("aurotrone dashboard")} on the Gateway host and open its link in your browser (use ${formatCliCommand("aurotrone dashboard --json --browser-only")} on a headless host).`,
      `If this browser needs administrator access, open Settings > Profile > Your access > Request admin, then run its displayed ${formatCliCommand("aurotrone devices approve <requestId>")} command on the Gateway host.`,
      `For external channels, run ${formatCliCommand("aurotrone channels add")} and complete a channel's setup to choose your operator account, including servers and groups without DM pairing.`,
      `For CLI channel pairing, run ${formatCliCommand("aurotrone pairing approve <channel> <code> --owner")} to set the first owner, only when no command owner is configured.`,
      "Without --owner, approval grants DM access only. Control UI channel-sender approval has a separate owner checkbox.",
      `For an existing channel sender, set commands.ownerAllowFrom to your channel user id, for example ${formatCliCommand("aurotrone config set commands.ownerAllowFrom '[\"telegram:123456789\"]'")}`,
      "Restart the Gateway after changing commands.ownerAllowFrom if it is already running.",
    ].join("\n"),
    "Command owner",
  );
}
