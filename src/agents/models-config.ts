import { captureRuntimeConfigAsyncReader } from "../config/io.runtime.js";
import type { AurotroneConfig } from "../config/types.aurotrone.js";
import { ensureAurotroneModelsJsonWithInput as ensureModelsJson } from "./models-config.core.js";

export async function ensureAurotroneModelsJson(
  config?: AurotroneConfig,
  agentDirOverride?: string,
  options: Parameters<typeof ensureModelsJson>[2] = {},
): ReturnType<typeof ensureModelsJson> {
  return ensureModelsJson(
    config ?? captureRuntimeConfigAsyncReader({ capture: true }),
    agentDirOverride,
    options,
  );
}
