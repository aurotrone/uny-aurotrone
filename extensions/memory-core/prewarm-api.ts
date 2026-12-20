import { listAgentIds } from "aurotrone/plugin-sdk/agent-scope-runtime";
import {
  resolveMemorySearchSyncConfig,
  type AurotroneConfig,
} from "aurotrone/plugin-sdk/memory-core-host-engine-foundation";

export async function prewarmMemorySearchWorker(cfg: AurotroneConfig): Promise<void> {
  if (!listAgentIds(cfg).some((id) => resolveMemorySearchSyncConfig(cfg, id))) {
    return;
  }
  const runtime = await import("./src/memory/manager-cpu-worker-runtime.js");
  await runtime.prewarmMemorySearchWorker();
}
