import { buildManifestModelProviderConfig } from "aurotrone/plugin-sdk/provider-catalog-shared";
import type { ModelProviderConfig } from "aurotrone/plugin-sdk/provider-model-shared";
import manifest from "./aurotrone.plugin.json" with { type: "json" };

export function buildTogetherProvider(): ModelProviderConfig {
  return buildManifestModelProviderConfig({
    providerId: "together",
    catalog: manifest.modelCatalog.providers.together,
  });
}
