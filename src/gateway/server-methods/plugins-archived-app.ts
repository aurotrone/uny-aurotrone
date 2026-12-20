import type {
  PluginsCatalogBrowseParams,
  PluginsCatalogBrowseResult,
} from "../../../packages/gateway-protocol/src/schema/plugins.js";
import type { AurotroneConfig } from "../../config/types.aurotrone.js";
import {
  fetchAuroHubPluginCatalog,
  fetchAuroHubPluginDetail,
} from "../../infra/aurohub-plugin-catalog.js";
import { pluginCatalogId } from "../../plugins/catalog-discovery.js";
import {
  registerAuroHubCatalogIconUrls,
  resolveAuroHubCatalogIconUrl,
} from "../../plugins/catalog-icon-registry.js";
import { resolvePluginControlPlaneWorkspace } from "../../plugins/control-plane-workspace.js";
import { getProcessGatewayPluginMetadataSnapshot } from "../../plugins/current-plugin-metadata-state.js";
import { hasIncompletePluginDiscovery } from "../../plugins/discovery-availability.js";
import { resolveManagedPluginMetadata } from "../../plugins/management-service.js";
import type { PluginDiagnostic } from "../../plugins/manifest-types.js";

export async function readArchivedApp(
  config: AurotroneConfig,
  { pluginId, slug }: NonNullable<PluginsCatalogBrowseParams["archivedApp"]>,
  showReinstallTarget: boolean,
  requestSignal?: AbortSignal,
): Promise<PluginsCatalogBrowseResult["archivedApp"]> {
  const metadata = resolveManagedPluginMetadata(config, process.env);
  if (metadata.index.plugins.some((record) => record.pluginId === pluginId)) {
    const pluginName = metadata.byPluginId.get(pluginId)?.name;
    return { installed: true, ...(pluginName ? { pluginName } : {}) };
  }
  const incomplete = (entries: readonly PluginDiagnostic[]) => {
    const relevant = entries.filter((entry) => !entry.pluginId || entry.pluginId === pluginId);
    return (
      relevant.some((entry) => entry.code === "workspace-scope-omitted") ||
      hasIncompletePluginDiscovery(relevant)
    );
  };
  if (
    (metadata.pluginIds && !metadata.pluginIds.includes(pluginId)) ||
    Object.hasOwn(metadata.index.installRecords, pluginId) ||
    incomplete(metadata.index.diagnostics) ||
    incomplete(metadata.diagnostics) ||
    (!getProcessGatewayPluginMetadataSnapshot() &&
      resolvePluginControlPlaneWorkspace({ config }).workspaceScope === "omitted")
  ) {
    return undefined;
  }

  const deadline = AbortSignal.timeout(5_000);
  const signal = requestSignal ? AbortSignal.any([requestSignal, deadline]) : deadline;
  const catalog = await fetchAuroHubPluginCatalog({
    signal,
    query: slug,
    intent: "official",
    limit: 1,
  }).catch(() => undefined);
  const connection = catalog?.connectionsIncomplete ? undefined : catalog?.connections?.[0];
  const matches = connection?.connectors.filter(
    (entry) => entry.id === pluginId && entry.appId === slug,
  );
  const connector = matches?.length === 1 ? matches[0] : undefined;
  if (!connection || !connector) {
    return { installed: false };
  }
  const detail = await fetchAuroHubPluginDetail({
    packageName: connector.packageName,
    signal,
  }).catch(() => undefined);
  if (!detail?.isOfficial || detail.runtimeId !== pluginId) {
    return { installed: false };
  }
  const { app } = connection;
  registerAuroHubCatalogIconUrls([app.iconUrl, detail.iconUrl]);
  const iconUrl = app.iconUrl && resolveAuroHubCatalogIconUrl(app.iconUrl);
  const pluginIconUrl = detail.iconUrl && resolveAuroHubCatalogIconUrl(detail.iconUrl);
  return {
    installed: false,
    pluginName: connector.name,
    ...(showReinstallTarget &&
      detail.downloadability.status !== "unavailable" && {
        catalogId: pluginCatalogId({ id: pluginId, aurohubPackage: detail.packageName }),
        packageName: detail.packageName,
      }),
    ...(iconUrl ? { iconUrl } : {}),
    ...(pluginIconUrl ? { pluginIconUrl } : {}),
  };
}
