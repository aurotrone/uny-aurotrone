import type { MemoryCitationsMode, AurotroneConfig } from "./config-utils.js";

type ResolvedMemoryBackendConfig = {
  backend: "builtin";
  citations: MemoryCitationsMode;
};

const DEFAULT_CITATIONS: MemoryCitationsMode = "auto";

export function resolveMemoryBackendConfig(params: {
  cfg: AurotroneConfig;
  agentId: string;
}): ResolvedMemoryBackendConfig {
  return {
    backend: "builtin",
    citations: params.cfg.memory?.citations ?? DEFAULT_CITATIONS,
  };
}
