import type { AurotroneConfig } from "../config/types.aurotrone.js";
import { normalizeAgentId } from "../routing/session-key.js";
import { AcpRuntimeError } from "./runtime/errors.js";

const ACP_DISABLED_MESSAGE = "ACP is disabled by policy (`acp.enabled=false`).";
const ACP_DISPATCH_DISABLED_MESSAGE =
  "ACP dispatch is disabled by policy (`acp.dispatch.enabled=false`).";

export function isAcpEnabledByPolicy(cfg: AurotroneConfig): boolean {
  return cfg.acp?.enabled !== false;
}

export function resolveAcpDispatchPolicyMessage(cfg: AurotroneConfig): string | null {
  if (!isAcpEnabledByPolicy(cfg)) {
    return ACP_DISABLED_MESSAGE;
  }
  return cfg.acp?.dispatch?.enabled === false ? ACP_DISPATCH_DISABLED_MESSAGE : null;
}

export function resolveAcpDispatchPolicyError(cfg: AurotroneConfig): AcpRuntimeError | null {
  const message = resolveAcpDispatchPolicyMessage(cfg);
  if (!message) {
    return null;
  }
  return new AcpRuntimeError("ACP_DISPATCH_DISABLED", message);
}

export function resolveAcpExplicitTurnPolicyError(cfg: AurotroneConfig): AcpRuntimeError | null {
  if (isAcpEnabledByPolicy(cfg)) {
    return null;
  }
  return new AcpRuntimeError("ACP_DISPATCH_DISABLED", ACP_DISABLED_MESSAGE);
}

function listAcpAllowedAgentIds(cfg: AurotroneConfig): string[] {
  return (cfg.acp?.allowedAgents ?? []).map(normalizeAgentId).filter(Boolean);
}

export function hasAcpAgentAllowlist(cfg: AurotroneConfig): boolean {
  return listAcpAllowedAgentIds(cfg).length > 0;
}

export function resolveAcpAgentPolicyError(
  cfg: AurotroneConfig,
  agentId: string,
): AcpRuntimeError | null {
  const allowed = listAcpAllowedAgentIds(cfg);
  if (allowed.length === 0 || allowed.includes(normalizeAgentId(agentId))) {
    return null;
  }
  return new AcpRuntimeError(
    "ACP_SESSION_INIT_FAILED",
    `ACP agent "${normalizeAgentId(agentId)}" is not allowed by policy.`,
  );
}
