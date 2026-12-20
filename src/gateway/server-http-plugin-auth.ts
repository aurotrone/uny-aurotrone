import { resolveBundledChannelGatewayAuthBypassPaths } from "../channels/plugins/gateway-auth-bypass.js";
import type { AurotroneConfig } from "../config/types.aurotrone.js";
import { registerPluginMetadataProcessMemoLifecycleClear } from "../plugins/plugin-metadata-lifecycle.js";
import type { PluginNodeCapabilitySurface } from "./plugin-node-capability.js";
import {
  isProtectedPluginRoutePathFromContext,
  type PluginRoutePathContext,
} from "./server/plugins-http/path-context.js";

export type ResolvePluginNodeCapabilityRoute = (
  pathContext: PluginRoutePathContext,
) => PluginNodeCapabilitySurface | undefined;

let pluginGatewayAuthBypassPathsCache = new WeakMap<AurotroneConfig, Promise<ReadonlySet<string>>>();

registerPluginMetadataProcessMemoLifecycleClear(() => {
  pluginGatewayAuthBypassPathsCache = new WeakMap();
});

async function resolvePluginGatewayAuthBypassPaths(
  configSnapshot: AurotroneConfig,
): Promise<Set<string>> {
  const paths = new Set<string>();
  for (const channelId of Object.keys(configSnapshot.channels ?? {})) {
    for (const path of await resolveBundledChannelGatewayAuthBypassPaths({
      channelId,
      cfg: configSnapshot,
    })) {
      paths.add(path);
    }
  }
  return paths;
}

export function getCachedPluginGatewayAuthBypassPaths(
  configSnapshot: AurotroneConfig,
): Promise<ReadonlySet<string>> {
  const cache = pluginGatewayAuthBypassPathsCache;
  const cached = cache.get(configSnapshot);
  if (cached) {
    return cached;
  }
  const resolved = resolvePluginGatewayAuthBypassPaths(configSnapshot).catch((error: unknown) => {
    cache.delete(configSnapshot);
    throw error;
  });
  cache.set(configSnapshot, resolved);
  return resolved;
}

export function shouldEnforceDefaultPluginGatewayAuth(
  pathContext: PluginRoutePathContext,
): boolean {
  return (
    pathContext.malformedEncoding ||
    pathContext.decodePassLimitReached ||
    isProtectedPluginRoutePathFromContext(pathContext)
  );
}
