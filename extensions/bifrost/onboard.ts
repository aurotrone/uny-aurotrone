import { resolveMergedModelProviderConfig } from "aurotrone/plugin-sdk/provider-catalog-shared";
import {
  applyProviderConfigWithModelCatalogPreset,
  type ModelDefinitionConfig,
  type AurotroneConfig,
} from "aurotrone/plugin-sdk/provider-onboard";
import { BIFROST_BASE_URL, normalizeBifrostBaseUrl } from "./defaults.js";

export function buildBifrostConnectionConfig(
  config: AurotroneConfig,
  baseUrl: string,
  anonymous: boolean,
): AurotroneConfig {
  const existing = resolveMergedModelProviderConfig(config, "bifrost");
  const sameEndpoint = existing && normalizeBifrostBaseUrl(existing.baseUrl) === baseUrl;
  return {
    ...config,
    models: {
      ...config.models,
      providers: {
        ...config.models?.providers,
        bifrost: {
          ...existing,
          baseUrl,
          api: "openai-completions",
          models: existing?.models ?? [],
          auth: anonymous ? "none" : undefined,
          apiKey: undefined,
          authHeader: undefined,
          headers: undefined,
          request: sameEndpoint
            ? { ...existing.request, auth: undefined, headers: undefined }
            : undefined,
        },
      },
    },
  };
}

export function applyBifrostModelConfig(config: AurotroneConfig, model: ModelDefinitionConfig) {
  return applyProviderConfigWithModelCatalogPreset(config, {
    providerId: "bifrost",
    baseUrl: config.models?.providers?.bifrost?.baseUrl ?? BIFROST_BASE_URL,
    api: "openai-completions",
    catalogModels: [model],
    aliases: [{ modelRef: `bifrost/${model.id}`, alias: "Bifrost" }],
  });
}
