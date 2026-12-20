import type { AgentPromptSurfaceKind } from "./types.js";

export function normalizeAgentPromptSurfaceKind(
  surface: AgentPromptSurfaceKind,
): AgentPromptSurfaceKind {
  return surface === "pi_main" ? "aurotrone_main" : surface;
}

export function isAurotroneMainPromptSurface(surface: AgentPromptSurfaceKind): boolean {
  return normalizeAgentPromptSurfaceKind(surface) === "aurotrone_main";
}
