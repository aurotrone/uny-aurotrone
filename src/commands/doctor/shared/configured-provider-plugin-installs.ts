import type { AurotroneConfig } from "../../../config/types.aurotrone.js";
import { resolveProviderInstallCatalogEntries } from "../../../plugins/provider-install-catalog.js";
import { collectConfiguredOfficialProviderPluginIds } from "./configured-provider-plugin-ids.js";
import { collectConfiguredProviderSelectionIds } from "./configured-provider-selection-ids.js";

export function collectConfiguredProviderPluginIds(params: {
  cfg: AurotroneConfig;
  env?: NodeJS.ProcessEnv;
}): string[] {
  const selectedProviderIds = collectConfiguredProviderSelectionIds(params.cfg);
  const pluginIds = new Set(collectConfiguredOfficialProviderPluginIds(params));
  if (selectedProviderIds.size > 0) {
    for (const entry of resolveProviderInstallCatalogEntries({
      config: params.cfg,
      env: params.env,
      includeUntrustedWorkspacePlugins: false,
    })) {
      if (
        [entry.providerId, ...(entry.providerAliases ?? [])].some((providerId) =>
          selectedProviderIds.has(providerId.toLowerCase()),
        )
      ) {
        pluginIds.add(entry.pluginId);
      }
    }
  }
  return [...pluginIds].toSorted((left, right) => left.localeCompare(right));
}
