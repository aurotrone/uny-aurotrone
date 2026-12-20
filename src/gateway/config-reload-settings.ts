import type { GatewayReloadMode } from "../config/types.gateway.js";
import type { AurotroneConfig } from "../config/types.aurotrone.js";

export function resolveGatewayReloadSettings(
  cfg: AurotroneConfig,
  debounceMs = 300,
): { mode: GatewayReloadMode; debounceMs: number } {
  return { mode: cfg.gateway?.reload?.mode === "off" ? "off" : "hybrid", debounceMs };
}
