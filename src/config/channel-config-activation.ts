import { isRecord } from "@aurotrone/normalization-core/record-coerce";
import type { AurotroneConfig } from "./types.aurotrone.js";

export function resolveChannelConfigRecord(
  cfg: AurotroneConfig,
  channelId: string,
): Record<string, unknown> | null {
  const entry = cfg.channels?.[channelId];
  return isRecord(entry) ? entry : null;
}

export function hasMeaningfulChannelConfig(value: unknown, channelId?: string): boolean {
  if (!isRecord(value)) {
    return false;
  }
  return Object.keys(value).some(
    (key) => key !== "enabled" && (channelId !== "msteams" || key !== "legacyWebhook"),
  );
}

export function hasMeaningfulChannelConfigShallow(value: unknown, channelId?: string): boolean {
  return (
    (isRecord(value) && value.enabled === true) || hasMeaningfulChannelConfig(value, channelId)
  );
}

export function resolveChannelConfigActivationFacts(config: AurotroneConfig): string[] {
  return (
    Object.keys(config.channels ?? {})
      .filter((channelId) => {
        const channel = resolveChannelConfigRecord(config, channelId);
        return channel?.enabled !== false && hasMeaningfulChannelConfigShallow(channel, channelId);
      })
      // oxlint-disable-next-line unicorn/no-array-sort -- filter created a private array.
      .sort()
  );
}
