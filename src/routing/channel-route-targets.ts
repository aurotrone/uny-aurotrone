import { isRecord as hasRecord } from "@aurotrone/normalization-core/record-coerce";
import { normalizeLowercaseStringOrEmpty } from "@aurotrone/normalization-core/string-coerce";
import { AgentSelectionRequiredError } from "../agents/agent-scope-config.js";
import { normalizeChatChannelId } from "../channels/ids.js";
import { listRouteBindings } from "../config/bindings.js";
import type { AurotroneConfig } from "../config/types.aurotrone.js";
import { resolveAgentRoute } from "./resolve-route.js";
import { DEFAULT_ACCOUNT_ID, normalizeAccountId, normalizeAgentId } from "./session-key.js";

type ChannelRouteTarget = {
  agentId: string;
  channels: string[];
};

const CHANNELS_CONFIG_META_KEYS = new Set(["defaults", "modelByChannel"]);

function normalizeConfiguredChannelKey(raw?: string | null): string {
  return normalizeChatChannelId(raw) ?? normalizeLowercaseStringOrEmpty(raw);
}

function listConfiguredChannelIds(cfg: AurotroneConfig): string[] {
  if (!hasRecord(cfg.channels)) {
    return [];
  }
  return Object.entries(cfg.channels)
    .filter(([id, value]) => {
      if (CHANNELS_CONFIG_META_KEYS.has(id)) {
        return false;
      }
      return !(hasRecord(value) && value.enabled === false);
    })
    .map(([id]) => normalizeConfiguredChannelKey(id))
    .filter(Boolean)
    .toSorted();
}

function listConfiguredChannelAccountIds(cfg: AurotroneConfig, channelId: string): string[] {
  if (!hasRecord(cfg.channels)) {
    return [];
  }
  const channel = Object.entries(cfg.channels).find(
    ([id]) => normalizeConfiguredChannelKey(id) === channelId,
  )?.[1];
  if (!hasRecord(channel) || !hasRecord(channel.accounts)) {
    return [];
  }
  return Object.entries(channel.accounts)
    .filter(([, value]) => !(hasRecord(value) && value.enabled === false))
    .map(([accountId]) => normalizeAccountId(accountId))
    .toSorted();
}

function addTarget(byAgent: Map<string, Set<string>>, agentId: string, channel: string): void {
  const normalizedAgentId = normalizeAgentId(agentId);
  const trimmedChannel = channel.trim();
  if (!trimmedChannel) {
    return;
  }
  const channels = byAgent.get(normalizedAgentId) ?? new Set<string>();
  channels.add(trimmedChannel);
  byAgent.set(normalizedAgentId, channels);
}

export function collectChannelRouteTargets(cfg: AurotroneConfig): ChannelRouteTarget[] {
  const byAgent = new Map<string, Set<string>>();

  for (const binding of listRouteBindings(cfg)) {
    addTarget(byAgent, binding.agentId, normalizeLowercaseStringOrEmpty(binding.match.channel));
  }

  for (const channel of listConfiguredChannelIds(cfg)) {
    const accountIds = listConfiguredChannelAccountIds(cfg, channel);
    const sampledAccountIds = accountIds.length > 0 ? accountIds : [DEFAULT_ACCOUNT_ID];
    for (const accountId of sampledAccountIds) {
      try {
        const route = resolveAgentRoute({ cfg, channel, accountId });
        addTarget(byAgent, route.agentId, channel);
      } catch (error) {
        if (!(error instanceof AgentSelectionRequiredError)) {
          throw error;
        }
      }
    }
  }

  return Array.from(byAgent.entries())
    .map(([agentId, channels]) => ({
      agentId,
      channels: Array.from(channels).toSorted(),
    }))
    .toSorted((a, b) => a.agentId.localeCompare(b.agentId));
}
