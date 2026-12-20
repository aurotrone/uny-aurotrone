import type { AurotroneConfig } from "../config/types.aurotrone.js";

export function createVisitorAccessPluginConfig(
  accountId: string,
  appId: string,
  apiToken: string,
): NonNullable<AurotroneConfig["plugins"]> {
  return {
    allow: ["visitor-access"],
    slots: { memory: "none" },
    entries: { "visitor-access": { enabled: true, config: { accountId, appId, apiToken } } },
  };
}
