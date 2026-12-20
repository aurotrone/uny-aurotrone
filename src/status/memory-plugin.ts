import {
  normalizeOptionalLowercaseString,
  normalizeOptionalString,
} from "@aurotrone/normalization-core/string-coerce";
import type { AurotroneConfig } from "../config/types.js";
import { defaultSlotIdForKey } from "../plugins/slots.js";

export type MemoryPluginStatus = {
  enabled: boolean;
  slot: string | null;
  reason?: string;
};

export function resolveMemoryPluginStatus(cfg: AurotroneConfig): MemoryPluginStatus {
  const pluginsEnabled = cfg.plugins?.enabled !== false;
  if (!pluginsEnabled) {
    return { enabled: false, slot: null, reason: "plugins disabled" };
  }
  const raw = normalizeOptionalString(cfg.plugins?.slots?.memory) ?? "";
  if (normalizeOptionalLowercaseString(raw) === "none") {
    return { enabled: false, slot: null, reason: 'plugins.slots.memory="none"' };
  }
  return { enabled: true, slot: raw || defaultSlotIdForKey("memory") };
}
