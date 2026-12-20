import { normalizeProviderId } from "@aurotrone/model-catalog-core/provider-id";
import type { AurotroneConfig } from "../config/types.aurotrone.js";
import { buildModelCatalogProviderAliasTargets } from "../model-catalog/manifest-planner.js";
import { normalizePluginsConfig, type NormalizedPluginsConfig } from "../plugins/config-state.js";
import { isManifestPluginAvailableForControlPlane } from "../plugins/manifest-contract-eligibility.js";
import type { PluginMetadataSnapshot } from "../plugins/plugin-metadata-snapshot.types.js";

export function createPreparedModelCatalogProviderNormalizer(
  metadataSnapshot: Pick<PluginMetadataSnapshot, "index" | "plugins">,
  config: AurotroneConfig,
  env?: NodeJS.ProcessEnv,
): (provider: string) => string {
  const aliases = new Map<string, string>();
  let normalizedConfig: NormalizedPluginsConfig | undefined;
  for (const plugin of metadataSnapshot.plugins) {
    if (
      !isManifestPluginAvailableForControlPlane({
        snapshot: metadataSnapshot,
        plugin,
        config,
        normalizedConfig:
          config.plugins && (normalizedConfig ??= normalizePluginsConfig(config.plugins)),
        env,
      })
    ) {
      continue;
    }
    for (const [target, providerAliases] of buildModelCatalogProviderAliasTargets(plugin)) {
      const canonicalProvider = normalizeProviderId(target);
      for (const alias of providerAliases) {
        const key = normalizeProviderId(alias);
        if (!aliases.has(key)) {
          aliases.set(key, canonicalProvider);
        }
      }
    }
  }
  return (provider) => {
    const normalizedProvider = normalizeProviderId(provider);
    return aliases.get(normalizedProvider) ?? normalizedProvider;
  };
}
