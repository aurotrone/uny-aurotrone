import { isRecord } from "@aurotrone/normalization-core/record-coerce";
import type { AurotroneConfig } from "../config/types.aurotrone.js";
import { isTruthyEnvValue } from "../infra/env.js";

export function isCoreCanvasHostEnabled(config?: AurotroneConfig): boolean {
  if (isTruthyEnvValue(process.env.AUROTRONE_SKIP_CANVAS_HOST)) {
    return false;
  }
  const host = config?.plugins?.entries?.canvas?.config?.host;
  return !isRecord(host) || host.enabled !== false;
}
