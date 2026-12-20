import { getRuntimeConfigSnapshot } from "../../config/runtime-snapshot.js";
import type { AurotroneConfig } from "../../config/types.aurotrone.js";
import { parseSecretRef } from "../../config/types.secrets.js";

function hasConfiguredSkillApiKeyRef(config?: AurotroneConfig): boolean {
  return Object.values(config?.skills?.entries ?? {}).some(
    (skillConfig) => parseSecretRef(skillConfig.apiKey) !== null,
  );
}

export function resolveSkillRuntimeConfig(config?: AurotroneConfig): AurotroneConfig | undefined {
  const runtimeConfig = getRuntimeConfigSnapshot();
  if (!runtimeConfig) {
    return config;
  }
  if (!config) {
    return runtimeConfig;
  }
  const runtimeHasRawSkillSecretRefs = hasConfiguredSkillApiKeyRef(runtimeConfig);
  const configHasRawSkillSecretRefs = hasConfiguredSkillApiKeyRef(config);
  if (runtimeHasRawSkillSecretRefs && !configHasRawSkillSecretRefs) {
    return config;
  }
  return runtimeConfig;
}
