import type { AuthProfileStore, AurotroneConfig } from "aurotrone/plugin-sdk/provider-auth";
import { resolveApiKeyForProvider } from "aurotrone/plugin-sdk/provider-auth-runtime";
import {
  resolveProviderHttpRequestConfig,
  sanitizeConfiguredModelProviderRequest,
  type ProviderRequestCapability,
} from "aurotrone/plugin-sdk/provider-http";
import { normalizeOptionalString } from "aurotrone/plugin-sdk/string-coerce-runtime";

const DEFAULT_FAL_BASE_URL = "https://fal.run";

export async function resolveFalHttpRequestConfig(params: {
  req: {
    cfg?: AurotroneConfig;
    agentDir?: string;
    authStore?: AuthProfileStore;
  };
  capability: ProviderRequestCapability;
}): Promise<ReturnType<typeof resolveProviderHttpRequestConfig>> {
  const auth = await resolveApiKeyForProvider({
    provider: "fal",
    cfg: params.req.cfg,
    agentDir: params.req.agentDir,
    store: params.req.authStore,
  });
  if (!auth.apiKey) {
    throw new Error("fal API key missing");
  }

  return resolveProviderHttpRequestConfig({
    baseUrl: normalizeOptionalString(params.req.cfg?.models?.providers?.fal?.baseUrl),
    defaultBaseUrl: DEFAULT_FAL_BASE_URL,
    request: sanitizeConfiguredModelProviderRequest(
      params.req.cfg?.models?.providers?.fal?.request,
    ),
    allowPrivateNetwork: false,
    defaultHeaders: {
      Authorization: `Key ${auth.apiKey}`,
      "Content-Type": "application/json",
    },
    provider: "fal",
    capability: params.capability,
    transport: "http",
  });
}
