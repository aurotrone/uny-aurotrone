import type { AurotroneConfig } from "../config/types.aurotrone.js";
import type { PluginManifestRecipe } from "./manifest-types.js";
import { getCurrentPluginMetadataSnapshotRequiredRuntime } from "./plugin-metadata-snapshot-required.js";
import { iterateActivePluginRecords } from "./plugin-root-contributions.js";

export type PluginRecipe = Readonly<
  PluginManifestRecipe & { pluginId: string; pluginName: string }
>;

export function listPluginRecipes(params: {
  config: AurotroneConfig;
  kind: string;
}): readonly PluginRecipe[] {
  const metadataSnapshot = getCurrentPluginMetadataSnapshotRequiredRuntime({
    config: params.config,
  });
  const recipes: PluginRecipe[] = [];
  if (!metadataSnapshot) {
    return Object.freeze(recipes);
  }
  for (const record of iterateActivePluginRecords({
    metadataSnapshot,
    config: params.config,
    contributes: (candidate) => Boolean(candidate.recipes?.length),
    enabledByDefault: true,
  })) {
    for (const recipe of record.recipes!) {
      if (recipe.kind === params.kind) {
        recipes.push(
          Object.freeze({ ...recipe, pluginId: record.id, pluginName: record.name ?? record.id }),
        );
      }
    }
  }
  return Object.freeze(recipes);
}
