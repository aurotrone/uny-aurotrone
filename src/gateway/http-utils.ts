import { randomUUID } from "node:crypto";
import type { IncomingMessage } from "node:http";
import {
  normalizeLowercaseStringOrEmpty,
  normalizeOptionalString,
} from "@aurotrone/normalization-core/string-coerce";
import {
  AgentSelectionRequiredError,
  listAgentIds,
  resolveDefaultAgentId,
} from "../agents/agent-scope.js";
import { DEFAULT_PROVIDER } from "../agents/defaults.js";
import { modelKey, parseModelRef, resolveDefaultModelForAgent } from "../agents/model-selection.js";
import { createModelVisibilityPolicy } from "../agents/model-visibility-policy.js";
import { getRuntimeConfig } from "../config/io.js";
import { readResolvedSessionEntryInWorker } from "../config/sessions/session-accessor.entry.js";
import { getCurrentPluginMetadataSnapshot } from "../plugins/current-plugin-metadata-snapshot.js";
import { getActivePluginRegistryWorkspaceDirFromState } from "../plugins/runtime-state.js";
import {
  buildAgentMainSessionKey,
  isAcpSessionKey,
  isCronSessionKey,
  isSubagentSessionKey,
  isValidAgentId,
  normalizeAgentId,
} from "../routing/session-key.js";
import {
  isAgentHarnessSessionKey,
  isAgentHarnessSessionStoreEntryProtected,
} from "../sessions/agent-harness-session-key.js";
import { normalizeMessageChannel } from "../utils/message-channel.js";
import { getHeader, type AuthorizedGatewayHttpRequest } from "./http-auth-utils.js";
import { ADMIN_SCOPE } from "./method-scopes.js";
import { loadGatewayModelCatalog } from "./server-model-catalog.js";
import { createSyntheticPluginRuntimeClient } from "./server-plugin-runtime-client.js";
import {
  authorizePreparedSessionMutation,
  withSessionSharingTarget,
} from "./session-sharing-policy.js";
import {
  prepareProjectedSessionSharing,
  prepareSessionSharingProfiles,
} from "./session-sharing-read.js";
import { isResolvedIncognitoSession } from "./session-sharing.js";
import { canonicalizeSessionKeyForAgent } from "./session-store-key.js";

export {
  authorizeControlUiReadRequestOrReply,
  authorizeControlUiSessionOwnerReadRequestOrReply,
  authorizeOpenAiCompatibleHttpModelOverride,
  authorizeGatewayHttpRequestOrReply,
  authorizeScopedGatewayHttpRequestOrReply,
  getHeader,
  resolveOpenAiCompatibleHttpSenderIsOwner,
  resolveSharedSecretHttpOperatorScopes,
  resolveTrustedHttpOperatorScopes,
  type AuthorizedGatewayHttpRequest,
} from "./http-auth-utils.js";

export const AUROTRONE_MODEL_ID = "aurotrone";
export const AUROTRONE_DEFAULT_MODEL_ID = "aurotrone/default";
const AGENT_MODEL_PATTERN = /^(?:aurotrone[:/]|agent:)(?<agentId>[a-z0-9][a-z0-9_-]{0,63})$/i;

class UnknownGatewayAgentError extends Error {
  constructor(readonly agentId: string) {
    super(`Unknown agent '${agentId}'.`);
    this.name = "UnknownGatewayAgentError";
  }
}

class GatewaySessionKeyOverrideError extends Error {
  constructor() {
    super("`x-aurotrone-session-key` cannot use reserved internal session namespaces.");
    this.name = "GatewaySessionKeyOverrideError";
  }
}

class InvalidGatewayModelError extends Error {
  constructor() {
    super("Invalid `model`. Use `aurotrone` or `aurotrone/<agentId>`.");
    this.name = "InvalidGatewayModelError";
  }
}

export function isUnknownGatewayAgentError(err: unknown): err is UnknownGatewayAgentError {
  return err instanceof UnknownGatewayAgentError;
}

export function isAgentSelectionRequiredError(err: unknown): err is AgentSelectionRequiredError {
  return err instanceof AgentSelectionRequiredError;
}

export function isGatewayAgentRequestError(err: unknown): err is Error {
  return (
    isAgentSelectionRequiredError(err) ||
    err instanceof InvalidGatewayModelError ||
    isUnknownGatewayAgentError(err)
  );
}

export function isGatewayRequestContextError(err: unknown): err is Error {
  return isGatewayAgentRequestError(err) || err instanceof GatewaySessionKeyOverrideError;
}

function assertKnownAgentId(agentId: string, cfg = getRuntimeConfig()): void {
  if (!listAgentIds(cfg).includes(agentId)) {
    throw new UnknownGatewayAgentError(agentId);
  }
}

function resolveAgentIdFromModel(
  model: string | undefined,
  cfg = getRuntimeConfig(),
): string | undefined {
  const raw = model?.trim();
  if (!raw) {
    return undefined;
  }
  const lowered = normalizeLowercaseStringOrEmpty(raw);
  if (lowered === AUROTRONE_MODEL_ID || lowered === AUROTRONE_DEFAULT_MODEL_ID) {
    return resolveDefaultAgentId(cfg);
  }

  const agentId = raw.match(AGENT_MODEL_PATTERN)?.groups?.agentId;
  if (!agentId) {
    return undefined;
  }
  return normalizeAgentId(agentId);
}

export function canonicalizeAurotroneAgentModelId(model: string | undefined): string | undefined {
  const raw = model?.trim();
  if (!raw) {
    return undefined;
  }
  const lowered = normalizeLowercaseStringOrEmpty(raw);
  if (lowered === AUROTRONE_MODEL_ID || lowered === AUROTRONE_DEFAULT_MODEL_ID) {
    return lowered;
  }
  const agentId = raw.match(AGENT_MODEL_PATTERN)?.groups?.agentId;
  return agentId ? `aurotrone/${normalizeAgentId(agentId)}` : undefined;
}

export function isAurotroneAgentModelId(model: string | undefined): boolean {
  return canonicalizeAurotroneAgentModelId(model) !== undefined;
}

export async function resolveOpenAiCompatModelOverride(params: {
  req: IncomingMessage;
  agentId: string;
  model: string | undefined;
}): Promise<{ modelOverride?: string; errorMessage?: string }> {
  const requestModel = params.model?.trim();
  if (requestModel && !isAurotroneAgentModelId(requestModel)) {
    return {
      errorMessage: "Invalid `model`. Use `aurotrone` or `aurotrone/<agentId>`.",
    };
  }

  const raw = getHeader(params.req, "x-aurotrone-model")?.trim();
  if (!raw) {
    return {};
  }

  const cfg = getRuntimeConfig();
  const defaultModelRef = resolveDefaultModelForAgent({ cfg, agentId: params.agentId });
  const defaultProvider = defaultModelRef?.provider ?? DEFAULT_PROVIDER;
  const workspaceDir = getActivePluginRegistryWorkspaceDirFromState();
  const manifestMetadataSnapshot = getCurrentPluginMetadataSnapshot({
    config: cfg,
    env: process.env,
    ...(workspaceDir ? { workspaceDir } : {}),
  });
  const modelManifestContext = {
    manifestPlugins: manifestMetadataSnapshot,
  };
  const parsed = parseModelRef(raw, defaultProvider, {
    allowManifestNormalization: true,
    allowPluginNormalization: true,
    ...modelManifestContext,
  });
  if (!parsed) {
    return { errorMessage: "Invalid `x-aurotrone-model`." };
  }

  const catalog = await loadGatewayModelCatalog({ agentId: params.agentId });
  const policy = createModelVisibilityPolicy({
    cfg,
    catalog,
    defaultProvider,
    agentId: params.agentId,
    allowManifestNormalization: true,
    allowPluginNormalization: true,
    ...modelManifestContext,
  });
  const normalized = modelKey(parsed.provider, parsed.model);
  if (!policy.allows(parsed)) {
    return {
      errorMessage: `Model '${normalized}' is not allowed for agent '${params.agentId}'.`,
    };
  }

  return { modelOverride: raw };
}

export function resolveAgentIdForRequest(params: {
  req: IncomingMessage;
  model: string | undefined;
}): string {
  const cfg = getRuntimeConfig();
  if (params.model?.trim() && !isAurotroneAgentModelId(params.model)) {
    throw new InvalidGatewayModelError();
  }

  const headerAgent =
    normalizeOptionalString(getHeader(params.req, "x-aurotrone-agent-id")) ||
    normalizeOptionalString(getHeader(params.req, "x-aurotrone-agent"));
  if (headerAgent) {
    if (!isValidAgentId(headerAgent)) {
      throw new UnknownGatewayAgentError(headerAgent);
    }
    const agentId = normalizeAgentId(headerAgent);
    assertKnownAgentId(agentId, cfg);
    return agentId;
  }

  const fromModel = resolveAgentIdFromModel(params.model, cfg);
  if (fromModel) {
    assertKnownAgentId(fromModel, cfg);
    return fromModel;
  }

  return resolveDefaultAgentId(cfg);
}

async function isReservedSessionKeyOverride(sessionKey: string, agentId: string): Promise<boolean> {
  const lowered = normalizeLowercaseStringOrEmpty(sessionKey);
  const harnessLookupKey = sessionKey.startsWith("agent:")
    ? sessionKey
    : canonicalizeSessionKeyForAgent(agentId, sessionKey);
  const harnessEntry = isAgentHarnessSessionKey(sessionKey)
    ? await readResolvedSessionEntryInWorker({
        cfg: getRuntimeConfig(),
        sessionKey: harnessLookupKey,
      })
    : undefined;
  const harnessKeyReserved =
    isAgentHarnessSessionKey(sessionKey) &&
    (!harnessEntry || isAgentHarnessSessionStoreEntryProtected(sessionKey, harnessEntry));
  return (
    lowered.startsWith("subagent:") ||
    lowered.startsWith("cron:") ||
    lowered.startsWith("acp:") ||
    harnessKeyReserved ||
    isSubagentSessionKey(sessionKey) ||
    isCronSessionKey(sessionKey) ||
    isAcpSessionKey(sessionKey)
  );
}

export async function resolveGatewayRequestContext(params: {
  req: IncomingMessage;
  model: string | undefined;
  user?: string | undefined;
  sessionPrefix: string;
}): Promise<{ agentId: string; sessionKey: string; messageChannel: string }> {
  const agentId = resolveAgentIdForRequest({ req: params.req, model: params.model });
  const explicit = getHeader(params.req, "x-aurotrone-session-key")?.trim();
  let sessionKey: string;
  if (explicit) {
    if (await isReservedSessionKeyOverride(explicit, agentId)) {
      throw new GatewaySessionKeyOverrideError();
    }
    sessionKey = explicit;
  } else {
    const user = params.user?.trim();
    const mainKey = user
      ? `${params.sessionPrefix}-user:${user}`
      : `${params.sessionPrefix}:${randomUUID()}`;
    sessionKey = buildAgentMainSessionKey({ agentId, mainKey });
  }

  const messageChannel =
    normalizeMessageChannel(getHeader(params.req, "x-aurotrone-message-channel")) ?? "webchat";

  return { agentId, sessionKey, messageChannel };
}

type OpenAiSessionAccess =
  | { allowed: true; sessionKey: string }
  | { allowed: false; message: string };

export async function authorizeOpenAiCompatibleHttpSession(params: {
  agentId: string;
  sessionKey: string;
  requestAuth: AuthorizedGatewayHttpRequest;
  senderIsOwner: boolean;
}): Promise<OpenAiSessionAccess> {
  const authenticatedUserProfile = params.requestAuth.authenticatedUserProfile;
  const client = createSyntheticPluginRuntimeClient({
    ...(authenticatedUserProfile ? { authenticatedUserProfile } : {}),
    operatorRoleActor: params.requestAuth.operatorRoleActor,
    aurotroneIdPrincipal: params.requestAuth.aurotroneIdPrincipal,
    operatorAccessAuthority: params.requestAuth.operatorAccessAuthority,
    scopes: params.senderIsOwner ? [ADMIN_SCOPE] : [],
  });
  const profiles = await prepareSessionSharingProfiles(client);
  return withSessionSharingTarget<OpenAiSessionAccess>(
    {
      cfg: getRuntimeConfig(),
      sessionKey: params.sessionKey,
      agentId: params.agentId,
    },
    (read) => {
      read.assertCurrent();
      const cfg = getRuntimeConfig();
      const membership = new Set(read.members.map((member) => member.identityId));
      const sharing = prepareProjectedSessionSharing({
        cfg,
        client,
        profiles,
        isMember: (_target, id) => membership.has(id),
      });
      const authorizationError = authorizePreparedSessionMutation(
        {
          cfg,
          client,
          sessionKey: params.sessionKey,
          agentId: params.agentId,
        },
        { target: read.target, membership },
        { policy: sharing.policy, aliases: profiles.readCurrent().profile?.aliases ?? new Set() },
      );
      if (authorizationError) {
        return { allowed: false, message: authorizationError.message };
      }
      if (
        !params.senderIsOwner &&
        !authenticatedUserProfile &&
        isResolvedIncognitoSession(
          { cfg, sessionKey: params.sessionKey, agentId: params.agentId },
          read.target,
        )
      ) {
        return { allowed: false, message: `missing scope: ${ADMIN_SCOPE}` };
      }
      // A retired main store can still contain the requested key. Never
      // redirect that history to another agent when resolving a main alias.
      if (read.storageTarget.agentId !== params.agentId) {
        return { allowed: false, message: "Select a session for the requested agent." };
      }
      return { allowed: true, sessionKey: read.storageTarget.canonicalKey };
    },
  );
}
