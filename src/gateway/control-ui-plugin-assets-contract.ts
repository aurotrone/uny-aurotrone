import { normalizeControlUiBasePath } from "./control-ui-shared.js";

export function controlUiPluginAssetRoot(basePath?: string | null): string {
  return `${normalizeControlUiBasePath(basePath)}/__aurotrone__/plugins/control-ui/`;
}

export function controlUiPluginAssetPrefix(pluginId: string, basePath?: string | null): string {
  return `${controlUiPluginAssetRoot(basePath)}${encodeURIComponent(pluginId)}/`;
}
