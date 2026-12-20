import type { AurotroneConfig } from "aurotrone/plugin-sdk/config-contracts";
import { normalizeProviderId } from "aurotrone/plugin-sdk/provider-model-shared";
import manifest from "./aurotrone.plugin.json" with { type: "json" };

const DEEPSEEK_API_ORIGIN = new URL(manifest.modelCatalog.providers.deepseek.baseUrl).origin;

export function isDeepSeekApiUrl(value: string | undefined): boolean {
  const baseUrl = value?.trim();
  if (!baseUrl) {
    return true;
  }
  const url = URL.parse(baseUrl);
  if (!url || url.protocol !== "https:" || url.username || url.password) {
    return false;
  }
  url.hostname = url.hostname.replace(/\.$/, "");
  return url.origin === DEEPSEEK_API_ORIGIN;
}

export function resolveDeepSeekModelKeyFallback(config?: AurotroneConfig) {
  const value = config?.models?.providers?.deepseek?.apiKey;
  if (value === undefined) {
    return undefined;
  }
  const usesDeepSeekApi = Object.entries(config?.models?.providers ?? {})
    .filter(([id]) => normalizeProviderId(id) === "deepseek")
    .every(
      ([, entry]) =>
        isDeepSeekApiUrl(entry.baseUrl) &&
        (entry.models ?? []).every((model) => isDeepSeekApiUrl(model.baseUrl)),
    );
  return usesDeepSeekApi ? { path: "models.providers.deepseek.apiKey", value } : undefined;
}
