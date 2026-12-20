import type { AurotroneConfig } from "../config/types.aurotrone.js";

export type AuditMessageMode = "off" | "direct" | "all";

export function isAuditLedgerEnabled(cfg: AurotroneConfig | undefined): boolean {
  return cfg?.logging?.audit?.enabled !== false;
}

export function isExecutionIdentityCollectionEnabled(cfg: AurotroneConfig | undefined): boolean {
  return isAuditLedgerEnabled(cfg) && cfg?.logging?.audit?.executionIdentity === true;
}

export function resolveAuditMessageMode(cfg: AurotroneConfig | undefined): AuditMessageMode {
  return cfg?.logging?.audit?.messages ?? "off";
}
