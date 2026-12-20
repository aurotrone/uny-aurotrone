import type { ModelApi } from "../config/types.models.js";
import type { AurotroneConfig } from "../config/types.aurotrone.js";
import { buildManifestBuiltInModelSuppressionResolver } from "../plugins/manifest-model-suppression.js";
import type { PluginMetadataSnapshot } from "../plugins/plugin-metadata-snapshot.types.js";

export function resolveBuiltInModelSuppressionFromManifest(params: {
  provider?: string | null;
  id?: string | null;
  baseUrl?: string | null;
  api?: ModelApi;
  config?: AurotroneConfig;
  unconditionalOnly?: boolean;
  workspaceDir?: string;
  metadataSnapshot?: PluginMetadataSnapshot;
}) {
  return buildManifestBuiltInModelSuppressionResolver({
    env: process.env,
    config: params.config,
    workspaceDir: params.workspaceDir,
    metadataSnapshot: params.metadataSnapshot,
  })(params);
}

export function shouldUnconditionallySuppress(params: {
  provider?: string | null;
  id?: string | null;
  config?: AurotroneConfig;
  workspaceDir?: string;
}): boolean {
  return (
    resolveBuiltInModelSuppressionFromManifest({ ...params, unconditionalOnly: true })?.suppress ??
    false
  );
}

export function buildSuppressedBuiltInModelError(params: {
  provider?: string | null;
  id?: string | null;
  baseUrl?: string | null;
  config?: AurotroneConfig;
  workspaceDir?: string;
}): string | undefined {
  return resolveBuiltInModelSuppressionFromManifest(params)?.errorMessage;
}

export function buildShouldSuppressBuiltInModelCore(params: {
  config?: AurotroneConfig;
  metadataSnapshot?: PluginMetadataSnapshot;
}): (input: { provider?: string | null; id?: string | null; baseUrl?: string | null }) => boolean {
  const resolver = buildManifestBuiltInModelSuppressionResolver({
    env: process.env,
    ...params,
  });
  return (input) => resolver(input)?.suppress ?? false;
}
