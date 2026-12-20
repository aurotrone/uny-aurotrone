import type { AurotroneConfig } from "../config/types.aurotrone.js";
import type { Model } from "../llm/types.js";
import type { PluginMetadataSnapshotOwnerMaps } from "../plugins/plugin-metadata-snapshot.types.js";
import { normalizeModelCompat } from "../plugins/provider-model-compat.js";
import { createProviderModelNormalizer } from "../plugins/provider-model-normalization.js";

type NormalizeDiscoveredModelOptions = {
  config?: AurotroneConfig;
  workspaceDir?: string;
  providerMetadataOwners?: PluginMetadataSnapshotOwnerMaps;
};

export function createDiscoveredAgentModelNormalizer(
  agentDir: string,
  options?: NormalizeDiscoveredModelOptions,
): (model: Model) => Model {
  const normalize = createProviderModelNormalizer({
    ...(options?.config !== undefined ? { config: options.config } : {}),
    ...(options?.workspaceDir !== undefined ? { workspaceDir: options.workspaceDir } : {}),
  });
  return (model) =>
    normalizeModelCompat(
      normalize({
        provider: model.provider,
        modelId: model.id,
        model,
        agentDir,
      }),
      options?.providerMetadataOwners,
    );
}
