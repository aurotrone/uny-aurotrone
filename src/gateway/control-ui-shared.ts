import { resolveGatewayPublicOrigin } from "../config/gateway-public-origin.js";
import type { AurotroneConfig } from "../config/types.aurotrone.js";
import { resolveAurotroneIdLinkOrigin } from "./aurotrone-id/auro-origin.js";

export function normalizeControlUiBasePath(basePath?: string | null): string {
  const value = basePath?.trim() ?? "";
  if (!value || value === "/") {
    return "";
  }
  const withSlash = value.startsWith("/") ? value : `/${value}`;
  return withSlash.endsWith("/") ? withSlash.slice(0, -1) : withSlash;
}

export function resolveNotificationLinkUrl(
  cfg: AurotroneConfig,
  relativePath: string,
): string | undefined {
  const origin = resolveAurotroneIdLinkOrigin() ?? resolveGatewayPublicOrigin(cfg);
  if (!origin) {
    return undefined;
  }
  return `${origin}${normalizeControlUiBasePath(cfg.gateway?.controlUi?.basePath)}/${relativePath}`;
}

export function resolveControlUiWebPushUrl(
  cfg: AurotroneConfig,
  relativePath: string,
  viaAurotroneId = false,
): string {
  const publicOrigin = resolveGatewayPublicOrigin(cfg);
  if (!publicOrigin || viaAurotroneId) {
    return relativePath;
  }
  const basePath = normalizeControlUiBasePath(cfg.gateway?.controlUi?.basePath);
  const gatewayUrl = `${publicOrigin.replace(/^https:/u, "wss:").replace(/^http:/u, "ws:")}${basePath}`;
  return `${relativePath}#${new URLSearchParams({ gatewayUrl })}`;
}
