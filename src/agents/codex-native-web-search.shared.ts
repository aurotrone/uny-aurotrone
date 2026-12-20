import type { AurotroneConfig } from "../config/types.aurotrone.js";

export function resolveCodexNativeWebSearchConfig(config: AurotroneConfig | undefined) {
  const nativeConfig = config?.tools?.web?.search?.openaiCodex;
  return {
    enabled: nativeConfig?.enabled === true,
    mode: nativeConfig?.mode ?? "cached",
    allowedDomains: nativeConfig?.allowedDomains,
    contextSize: nativeConfig?.contextSize,
    userLocation: nativeConfig?.userLocation,
  };
}

export function describeCodexNativeWebSearch(
  config: AurotroneConfig | undefined,
): string | undefined {
  if (config?.tools?.web?.search?.enabled === false) {
    return undefined;
  }

  const nativeConfig = resolveCodexNativeWebSearchConfig(config);
  if (!nativeConfig.enabled) {
    return undefined;
  }
  return `Codex native search: ${nativeConfig.mode} for Codex-capable models`;
}
