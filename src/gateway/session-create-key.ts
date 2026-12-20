import { createHash, randomUUID } from "node:crypto";
import { normalizeOptionalLowercaseString } from "@aurotrone/normalization-core/string-coerce";
import type { SessionCatalogLocator } from "../../packages/gateway-protocol/src/index.js";
import type { AurotroneConfig } from "../config/types.aurotrone.js";
import { toAgentStoreSessionKey } from "../routing/session-key.js";

export function buildSessionCatalogImportKey(
  agentId: string,
  locator: SessionCatalogLocator,
): string {
  const digest = createHash("sha256")
    .update(
      JSON.stringify([
        locator.catalogId,
        locator.hostId,
        locator.sourceHomeId ?? null,
        locator.threadId,
      ]),
    )
    .digest("hex");
  return toAgentStoreSessionKey({ agentId, requestKey: `catalog-import:${digest}` });
}

export function buildDashboardSessionKey(
  agentId: string,
  options: { incognito?: boolean } = {},
): string {
  const opaqueId = `${options.incognito ? "incognito-" : ""}${randomUUID()}`;
  return `agent:${agentId}:dashboard:${opaqueId}`;
}

export function resolveSessionCreateTargetKey(params: {
  cfg: AurotroneConfig;
  agentId: string;
  requestedKey?: string;
}): string | undefined {
  const { cfg, agentId, requestedKey } = params;
  const loweredRequestedKey = normalizeOptionalLowercaseString(requestedKey);
  return requestedKey
    ? loweredRequestedKey === "global" || loweredRequestedKey === "unknown"
      ? loweredRequestedKey
      : toAgentStoreSessionKey({ agentId, requestKey: requestedKey, mainKey: cfg.session?.mainKey })
    : undefined;
}
