import { createLazyRuntimeModule } from "aurotrone/plugin-sdk/lazy-runtime";
import {
  createWebSearchProviderContractFields,
  WEB_SEARCH_QUERY_COUNT_PROPERTIES,
  type WebSearchProviderPlugin,
} from "aurotrone/plugin-sdk/provider-web-search-contract";

const loadRuntime = createLazyRuntimeModule(() => import("./web-search-runtime.js"));

export function createAuroRouterWebSearchProvider(): WebSearchProviderPlugin {
  return {
    id: "aurorouter",
    label: "AuroRouter",
    hint: "Search through a granted AuroRouter endpoint",
    authProviderId: "aurorouter",
    envVars: ["AUROROUTER_API_KEY"],
    placeholder: "AuroRouter proxy key",
    signupUrl: "https://aurorouter.aurotrone.ai",
    configPath: null,
    credentialPath: "models.providers.aurorouter.apiKey",
    ...createWebSearchProviderContractFields({
      credentialPath: "models.providers.aurorouter.apiKey",
      inactiveSecretPaths: [],
      searchCredential: { type: "none" },
      selectionPluginId: "aurorouter",
    }),
    getConfiguredCredentialValue: (cfg) => cfg?.models?.providers?.aurorouter?.apiKey,
    createTool: (ctx) => ({
      description: "Search the web through an eligible AuroRouter catalog endpoint.",
      parameters: {
        type: "object",
        properties: WEB_SEARCH_QUERY_COUNT_PROPERTIES,
        required: ["query"],
        additionalProperties: false,
      },
      execute: async (args, execution) => {
        execution?.signal?.throwIfAborted();
        const { searchAuroRouter } = await loadRuntime();
        return searchAuroRouter(ctx, args, execution);
      },
    }),
  };
}
