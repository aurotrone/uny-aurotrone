import { buildManifestModelProviderConfig } from "aurotrone/plugin-sdk/provider-catalog-shared";
import type { ModelProviderConfig } from "aurotrone/plugin-sdk/provider-model-shared";
import manifest from "./aurotrone.plugin.json" with { type: "json" };

export function buildLongCatProvider(): ModelProviderConfig {
  return buildManifestModelProviderConfig({
    providerId: "longcat",
    catalog: manifest.modelCatalog.providers.longcat,
  });
}
