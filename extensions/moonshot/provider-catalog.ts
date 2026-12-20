import {
  buildManifestModelProviderConfig,
  readManifestProviderDefaultModelRef,
  type ProviderCatalogContext,
} from "aurotrone/plugin-sdk/provider-catalog-shared";
import type { ModelProviderConfig } from "aurotrone/plugin-sdk/provider-model-shared";
import manifest from "./aurotrone.plugin.json" with { type: "json" };

export {
  isNativeMoonshotBaseUrl,
  MOONSHOT_BASE_URL,
  MOONSHOT_CN_BASE_URL,
} from "./provider-policy-api.js";
export const MOONSHOT_DEFAULT_MODEL_REF = readManifestProviderDefaultModelRef(
  manifest,
  "moonshot",
)!;
export const MOONSHOT_DEFAULT_MODEL_ID = MOONSHOT_DEFAULT_MODEL_REF.slice("moonshot/".length);

export function buildMoonshotProvider(
  manifestModelDefaults?: ProviderCatalogContext["manifestModelDefaults"],
): ModelProviderConfig {
  return buildManifestModelProviderConfig({
    providerId: "moonshot",
    catalog: manifest.modelCatalog.providers.moonshot,
    manifestModelDefaults,
  });
}
