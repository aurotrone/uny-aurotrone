import crypto from "node:crypto";
import type { AurotroneConfig } from "aurotrone/plugin-sdk/config-contracts";
import { resolveSandboxedSessionCreation } from "aurotrone/plugin-sdk/realtime-voice";
import { parseAgentSessionKey } from "aurotrone/plugin-sdk/routing";
import { isRecord } from "aurotrone/plugin-sdk/string-coerce-runtime";
import type { AurotronePluginApi } from "../api.js";
import type { CallRecord, CallSessionCreation } from "./types.js";

type AgentRuntime = AurotronePluginApi["runtime"]["agent"];

export async function resolveCallSessionCreation(params: {
  cfg: AurotroneConfig;
  agentRuntime: AgentRuntime;
  agentId: string;
  client?: Parameters<typeof resolveSandboxedSessionCreation>[0];
  requesterSessionKey?: string;
}): Promise<CallSessionCreation | undefined> {
  const operator = params.client
    ? await resolveSandboxedSessionCreation(params.client, params.cfg)
    : undefined;
  if (operator?.sandbox === "required") {
    return { actor: operator.actor, sandbox: "required" };
  }
  const sessionKey = params.requesterSessionKey;
  if (!sessionKey) {
    return undefined;
  }
  const agentId = parseAgentSessionKey(sessionKey)?.agentId ?? params.agentId;
  const requester = await params.agentRuntime.session.getSessionEntryAsync({
    agentId,
    storePath: params.agentRuntime.session.resolveStorePath(params.cfg.session?.store, { agentId }),
    sessionKey,
    readConsistency: "latest",
  });
  return requester?.sandbox === "required"
    ? { actor: requester.createdActor, sandbox: "required" }
    : undefined;
}

export function readCallSessionCreation(
  call: Pick<CallRecord, "metadata">,
): CallSessionCreation | undefined {
  const creation = call.metadata?.sessionCreation;
  if (!isRecord(creation) || creation.sandbox !== "required") {
    return undefined;
  }
  if (!isRecord(creation.actor)) {
    return { sandbox: "required" };
  }
  // SAFETY: only resolveCallSessionCreation writes this field, from a session row or the Gateway owner.
  const actor = creation.actor as CallSessionCreation["actor"];
  return { actor, sandbox: "required" };
}

export async function ensureRequiredCallSession(params: {
  agentRuntime: AgentRuntime;
  agentId: string;
  storePath: string;
  sessionKey: string;
  creation: CallSessionCreation;
  createMissing: boolean;
}): Promise<void> {
  const { agentRuntime, creation, createMissing, ...scope } = params;
  if (!parseAgentSessionKey(scope.sessionKey)) {
    throw new Error(
      `This call requires a sandboxed session; "${scope.sessionKey}" is not an agent session.`,
    );
  }
  const existing = await agentRuntime.session.getSessionEntryAsync({
    ...scope,
    readConsistency: "latest",
  });
  if (!existing?.sessionId && !createMissing) {
    return;
  }
  const now = Date.now();
  const entry = existing?.sessionId
    ? existing
    : await agentRuntime.session.prepareSessionEntryPatch({
        ...scope,
        fallbackEntry: {
          createdVia: "talk",
          ...(creation.actor ? { createdActor: creation.actor } : {}),
          createdAt: now,
          sandbox: "required",
          sessionId: crypto.randomUUID(),
          updatedAt: now,
        },
        prepare: () => ({ updatedAt: now }),
      });
  if (entry?.sandbox !== "required") {
    throw new Error(
      `This call requires a sandboxed session; "${scope.sessionKey}" was created without one.`,
    );
  }
}
