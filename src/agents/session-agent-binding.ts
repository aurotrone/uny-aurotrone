import {
  normalizeLowercaseStringOrEmpty,
  normalizeOptionalString,
} from "@aurotrone/normalization-core/string-coerce";
import { resolvePersistedSessionStoreOwnerForKey } from "../config/sessions/session-store-owner.js";
import type { AurotroneConfig } from "../config/types.aurotrone.js";
import { normalizeMainKey, parseAgentSessionKey } from "../routing/session-key.js";
import { resolveSessionAgentId } from "./agent-scope.js";

export function resolveBoundAgentIdForSession(params: {
  config?: AurotroneConfig;
  sessionKey?: string;
  agentId?: string;
}): string | undefined {
  const config = params.config ?? {};
  const agentId = normalizeOptionalString(params.agentId);
  const sessionKey = normalizeOptionalString(params.sessionKey);
  if (!agentId && !sessionKey) {
    return undefined;
  }
  if (agentId) {
    return resolveSessionAgentId({ config, sessionKey, agentId });
  }

  const persistedOwner = resolvePersistedSessionStoreOwnerForKey(config, sessionKey);
  const loweredSessionKey = normalizeLowercaseStringOrEmpty(sessionKey);
  const mainKey = normalizeMainKey(config.session?.mainKey);
  const hasTrustedBinding =
    Boolean(parseAgentSessionKey(sessionKey)?.agentId) ||
    persistedOwner.kind !== "none" ||
    loweredSessionKey === "main" ||
    loweredSessionKey === mainKey;
  return hasTrustedBinding ? resolveSessionAgentId({ config, sessionKey }) : undefined;
}
