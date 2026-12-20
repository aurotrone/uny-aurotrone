import { resolveGatewayPublicOrigin } from "../config/gateway-public-origin.js";
import type { AurotroneConfig } from "../config/types.aurotrone.js";
import type { ResolvedGatewayAuth } from "./auth-resolve.js";
import { normalizeControlUiBasePath } from "./control-ui-shared.js";
import {
  getNextTailscaleServeSignal,
  getTailscalePublishedOrigin,
} from "./tailscale-published-origin.js";

export function resolveControlUiIdentity(
  cfg: AurotroneConfig,
  auth: ResolvedGatewayAuth,
): { url?: string; signal?: AbortSignal } | undefined {
  if (cfg.gateway?.controlUi?.enabled === false) {
    return undefined;
  }
  let origin: string | undefined;
  let signal: AbortSignal | undefined;
  if (auth.mode === "trusted-proxy") {
    origin = resolveGatewayPublicOrigin(cfg);
  } else if (auth.mode !== "none" && auth.allowTailscale) {
    const published = getTailscalePublishedOrigin();
    if (published?.mode === "serve") {
      origin = published.origin;
      signal = published.signal;
    } else if (!published) {
      return { signal: getNextTailscaleServeSignal() };
    }
  }
  if (!origin?.startsWith("https://")) {
    return undefined;
  }
  return {
    url: `${origin}${normalizeControlUiBasePath(cfg.gateway?.controlUi?.basePath)}/`,
    signal,
  };
}
