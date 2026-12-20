import type { AurotroneConfig } from "../config/types.aurotrone.js";
import * as capabilityProviderRuntime from "../plugins/capability-provider-runtime.js";
import {
  buildCapabilityProviderIndex,
  normalizeCapabilityProviderId,
} from "../plugins/provider-registry-shared.js";

type MediaProviderRegistryKey =
  | "imageGenerationProviders"
  | "videoGenerationProviders"
  | "musicGenerationProviders"
  | "realtimeTranscriptionProviders"
  | "transcriptSourceProviders";

export function createMediaProviderRegistry<TKey extends MediaProviderRegistryKey>(
  key: TKey,
  options: { directLookup?: boolean } = {},
) {
  const buildProviderIndex = (
    mode: "canonical" | "aliases",
    cfg?: AurotroneConfig,
    additionalProviderIds?: readonly string[],
  ) =>
    buildCapabilityProviderIndex(
      capabilityProviderRuntime.resolvePluginCapabilityProviders({
        key,
        cfg,
        additionalProviderIds,
      }),
      mode,
    );

  return {
    listProviders: (cfg?: AurotroneConfig, additionalProviderIds?: readonly string[]) => [
      ...buildProviderIndex("canonical", cfg, additionalProviderIds).values(),
    ],
    getProvider: (providerId: string | undefined, cfg?: AurotroneConfig) => {
      const normalized = normalizeCapabilityProviderId(providerId);
      if (!normalized) {
        return undefined;
      }
      return options.directLookup
        ? capabilityProviderRuntime.resolvePluginCapabilityProvider({
            key,
            providerId: normalized,
            cfg,
          })
        : buildProviderIndex("aliases", cfg).get(normalized);
    },
  };
}
