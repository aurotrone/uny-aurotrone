import { loadAurotronePlugins } from "./loader-runtime-load.js";
import type { PluginLoadOptions } from "./loader-types.js";
export { resolveCompatibleRuntimePluginRegistry } from "./active-runtime-registry.js";
export {
  clearPluginRegistryLoadCache,
  isPluginRegistryLoadInFlight,
  resolvePluginRegistryLoadCacheKey,
} from "./loader-cache.js";
export {
  resolveRuntimePluginRegistry,
  isAsyncPluginRegistryLoadBlocked,
  acquirePluginRegistryForInspection,
  loadAndActivateRootPluginRegistry,
  loadAurotronePluginsAsync,
} from "./loader-runtime-load.js";

export function loadPluginRegistryHandle(options: PluginLoadOptions = {}) {
  return loadAurotronePlugins({ ...options, activate: false });
}

export async function loadAurotronePluginCliRegistry(options: PluginLoadOptions = {}) {
  return loadAurotronePlugins({
    ...options,
    mode: "cli-metadata",
    activate: false,
  });
}

export { loadAurotronePlugins };
export type { PluginLoadOptions };
