import type { AurotroneConfig } from "aurotrone/plugin-sdk/config-contracts";
import { resolveOptionalIntegerOption } from "aurotrone/plugin-sdk/number-runtime";
import { readRuntimeConfig as getRuntimeConfig } from "aurotrone/plugin-sdk/runtime-config-snapshot";

export function resolveRuntimeImageSanitization(
  getConfig: () => AurotroneConfig = getRuntimeConfig,
): { maxDimensionPx: number } | undefined {
  const maxDimensionPx = resolveOptionalIntegerOption(
    getConfig().agents?.defaults?.imageMaxDimensionPx,
    { min: 1 },
  );
  if (maxDimensionPx === undefined) {
    return undefined;
  }
  return { maxDimensionPx };
}
