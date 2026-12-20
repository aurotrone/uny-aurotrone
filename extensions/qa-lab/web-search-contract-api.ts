import type { WebSearchProviderPlugin } from "aurotrone/plugin-sdk/provider-web-search-contract";
import { createQaLabWebSearchProviderBase } from "./src/qa-web-search-provider.shared.js";

export function createQaLabWebSearchProvider(): WebSearchProviderPlugin {
  return {
    ...createQaLabWebSearchProviderBase(),
    createTool: () => null,
  };
}
