import type { ProviderCatalogOutcome } from "aurotrone/plugin-sdk/provider-catalog-shared";
import { OPENAI_API_BASE_URL, resolveOpenAICodexModelsEndpoint } from "./base-url.js";
import { readCodexModelRows } from "./codex-model-rows.js";
import {
  readOpenAIModelAccessPrograms,
  readOpenAIModelServiceTiers,
} from "./model-service-tiers.js";

export async function discoverOpenAIPlatformModelCapabilities(params: {
  apiKey: string;
}): Promise<Pick<ProviderCatalogOutcome, "modelAccessPrograms" | "modelServiceTiers"> | undefined> {
  const { getCachedLiveCatalogValue } = await import("aurotrone/plugin-sdk/provider-catalog-shared");
  const { fetchLiveProviderModelRows } =
    await import("aurotrone/plugin-sdk/provider-catalog-live-runtime");
  try {
    const endpoint = await resolveOpenAICodexModelsEndpoint();
    return await getCachedLiveCatalogValue({
      keyParts: ["openai", "platform-model-capabilities", endpoint, params.apiKey],
      ttlMs: 60_000,
      load: async (signal) => {
        const rows = await fetchLiveProviderModelRows({
          providerId: "openai",
          endpoint,
          discoveryApiKey: params.apiKey,
          signal,
          auditContext: "openai-access-program-discovery",
          readRows: readCodexModelRows,
        });
        const route = { api: "openai-responses", baseUrl: OPENAI_API_BASE_URL };
        return {
          modelAccessPrograms: readOpenAIModelAccessPrograms(rows, {
            ...route,
            runtimeIds: ["aurotrone", "codex"],
          }),
          modelServiceTiers: readOpenAIModelServiceTiers(rows, {
            ...route,
            runtimeIds: ["aurotrone"],
          }),
        };
      },
    });
  } catch {
    return undefined;
  }
}
