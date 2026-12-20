import type { AurotroneConfig } from "../../config/types.aurotrone.js";
import { readAgentConfigEntry, tryResolveSoleAgentId } from "../agent-scope-config.js";

export function resolveAgentSshNodes(config?: AurotroneConfig, agentId?: string) {
  const nodes = config?.gateway?.nodes?.ssh;
  if (!nodes || !config?.agents?.entries) {
    return nodes;
  }
  const id = agentId ?? tryResolveSoleAgentId(config);
  const agent = id && readAgentConfigEntry(config, id);
  if (!agent) {
    return undefined;
  }
  const allowed = agent.tools?.exec?.allowMachines;
  return allowed
    ? Object.fromEntries(Object.entries(nodes).filter(([name]) => allowed.includes(name)))
    : nodes;
}
