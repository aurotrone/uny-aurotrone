import type { AurotroneConfig } from "../../config/types.aurotrone.js";

export function createReplyAgentDefaults(workspace: string) {
  return {
    workspace,
    skipBootstrap: true,
    model: { primary: "mock-openai/gpt-5.6-luna" },
    models: { "mock-openai/gpt-5.6-luna": { agentRuntime: { id: "aurotrone" as const } } },
  };
}

export function withVerboseDefault(config: AurotroneConfig) {
  return { ...config, agents: { defaults: { verboseDefault: "on" as const } } };
}
