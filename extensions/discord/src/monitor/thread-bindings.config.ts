import type { AurotroneConfig } from "aurotrone/plugin-sdk/config-contracts";
import {
  resolveThreadBindingIdleTimeoutMsForChannel,
  resolveThreadBindingMaxAgeMsForChannel,
  resolveThreadBindingsEnabled,
} from "aurotrone/plugin-sdk/conversation-runtime";

export { resolveThreadBindingsEnabled };

export function resolveDiscordThreadBindingIdleTimeoutMs(params: {
  cfg: AurotroneConfig;
  accountId?: string;
}): number {
  return resolveThreadBindingIdleTimeoutMsForChannel({ ...params, channel: "discord" });
}

export function resolveDiscordThreadBindingMaxAgeMs(params: {
  cfg: AurotroneConfig;
  accountId?: string;
}): number {
  return resolveThreadBindingMaxAgeMsForChannel({ ...params, channel: "discord" });
}
