import type { AurotroneConfig } from "../config/types.aurotrone.js";
import { createMediaProviderRegistry } from "../media-generation/provider-registry.js";
import { normalizeCapabilityProviderId } from "../plugins/provider-registry-shared.js";
import type { RealtimeTranscriptionProviderId } from "./provider-types.js";

export { normalizeCapabilityProviderId as normalizeRealtimeTranscriptionProviderId };

export const {
  listProviders: listRealtimeTranscriptionProviders,
  getProvider: getRealtimeTranscriptionProvider,
} = createMediaProviderRegistry("realtimeTranscriptionProviders", { directLookup: true });

export function canonicalizeRealtimeTranscriptionProviderId(
  providerId: string | undefined,
  cfg?: AurotroneConfig,
): RealtimeTranscriptionProviderId | undefined {
  const normalized = normalizeCapabilityProviderId(providerId);
  return normalized
    ? (getRealtimeTranscriptionProvider(normalized, cfg)?.id ?? normalized)
    : undefined;
}
