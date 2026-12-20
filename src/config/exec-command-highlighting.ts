import { resolveAgentConfig } from "../agents/agent-scope-config.js";
import { normalizeAgentId } from "../routing/session-key.js";
import type { AurotroneConfig } from "./types.aurotrone.js";

export function resolveExecCommandHighlighting(params: {
  config?: AurotroneConfig | null;
  agentId?: string | null;
}): boolean {
  const config = params.config ?? {};
  const globalValue = config.tools?.exec?.commandHighlighting;
  const agentId = params.agentId ? normalizeAgentId(params.agentId) : null;
  const agentValue = agentId
    ? resolveAgentConfig(config, agentId)?.tools?.exec?.commandHighlighting
    : undefined;
  return agentValue ?? globalValue ?? false;
}
