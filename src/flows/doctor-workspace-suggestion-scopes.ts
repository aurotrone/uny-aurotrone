import { listAgentIds, resolveAgentWorkspaceDir } from "../agents/agent-scope.js";
import type { AurotroneConfig } from "../config/types.aurotrone.js";

type DoctorWorkspaceSuggestionScope = {
  agentId: string;
  workspaceDir: string;
  labelAgent: boolean;
};

export function resolveDoctorWorkspaceSuggestionScopes(
  cfg: AurotroneConfig,
): DoctorWorkspaceSuggestionScope[] {
  const agentIds = listAgentIds(cfg);
  const labelAgent = agentIds.length > 1;
  return agentIds.map((agentId) => ({
    agentId,
    workspaceDir: resolveAgentWorkspaceDir(cfg, agentId),
    labelAgent,
  }));
}
