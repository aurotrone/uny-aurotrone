import {
  findNormalizedProviderValue,
  normalizeProviderId,
} from "@aurotrone/model-catalog-core/provider-id";
import type { AurotroneConfig } from "../config/types.aurotrone.js";

export const OPENAI_COMPATIBLE_EMBEDDING_PROVIDER_ID = "openai-compatible";
export const OPENAI_COMPATIBLE_MODEL_APIS: ReadonlySet<string> = new Set([
  "openai-completions",
  "openai-responses",
]);

export function resolveConfiguredGenericEmbeddingProviderId(
  providerId: string,
  cfg?: AurotroneConfig,
): string | undefined {
  const providers = cfg?.models?.providers;
  const providerConfig =
    providers?.[providerId] ?? findNormalizedProviderValue(providers, providerId);
  if (!providerConfig) {
    return undefined;
  }
  const api = providerConfig.api?.trim();
  const normalizedApi = api ? normalizeProviderId(api) : undefined;
  const resolvedProviderId = normalizedApi
    ? OPENAI_COMPATIBLE_MODEL_APIS.has(normalizedApi)
      ? OPENAI_COMPATIBLE_EMBEDDING_PROVIDER_ID
      : normalizedApi
    : providerConfig.baseUrl?.trim()
      ? OPENAI_COMPATIBLE_EMBEDDING_PROVIDER_ID
      : undefined;
  return resolvedProviderId && resolvedProviderId !== normalizeProviderId(providerId)
    ? resolvedProviderId
    : undefined;
}
