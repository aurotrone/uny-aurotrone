import { buildManifestModelProviderConfig } from "aurotrone/plugin-sdk/provider-model-metadata";
import type { ProviderPlugin } from "aurotrone/plugin-sdk/provider-model-shared";
import manifest from "./aurotrone.plugin.json" with { type: "json" };

const PROVIDER_ID = "groq";

const groqProviderDiscovery: ProviderPlugin = {
  id: PROVIDER_ID,
  label: "Groq",
  docsPath: "/providers/groq",
  auth: [],
  staticCatalog: {
    order: "simple",
    run: async () => ({
      provider: buildManifestModelProviderConfig({
        providerId: PROVIDER_ID,
        catalog: manifest.modelCatalog.providers.groq,
      }),
    }),
  },
};

export default groqProviderDiscovery;
