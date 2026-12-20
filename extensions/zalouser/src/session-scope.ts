import type { AurotroneConfig } from "aurotrone/plugin-sdk/config-contracts";

export function resolveZalouserDmSessionScope(config: AurotroneConfig) {
  const configured = config.session?.dmScope;
  return configured === "main" || !configured ? "per-channel-peer" : configured;
}
