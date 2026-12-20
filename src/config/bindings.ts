import type { AgentAcpBinding, AgentBinding, AgentRouteBinding } from "./types.agents.js";
import type { AurotroneConfig } from "./types.aurotrone.js";

export function isRouteBinding(binding: AgentBinding): binding is AgentRouteBinding {
  return binding.type !== "acp";
}

export function listConfiguredBindings(cfg: AurotroneConfig): AgentBinding[] {
  return Array.isArray(cfg.bindings) ? cfg.bindings : [];
}

export function listRouteBindings(cfg: AurotroneConfig): AgentRouteBinding[] {
  return listConfiguredBindings(cfg).filter(isRouteBinding);
}

export function listAcpBindings(cfg: AurotroneConfig): AgentAcpBinding[] {
  return listConfiguredBindings(cfg).filter((binding) => binding.type === "acp");
}
