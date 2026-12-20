import type { SessionEntry } from "../config/sessions/types.js";
import type { AurotroneConfig } from "../config/types.aurotrone.js";
import {
  readSessionWorkerPlacementAsync,
  type SessionWorkerPlacementContext,
} from "../gateway/worker-environments/session-placement-lifecycle.js";
import { isActiveSandboxPlacementForSession } from "../gateway/worker-environments/worker-turn-sandbox.js";
import { resolvePreparedSandboxRuntimeStatus } from "./sandbox/runtime-status.js";
import type { SandboxToolPolicy } from "./sandbox/types.js";

export async function resolveSessionToolPreviewSandboxPolicy(params: {
  cfg: AurotroneConfig;
  agentId: string;
  sessionKey: string;
  sessionEntry:
    | Pick<SessionEntry, "sessionId" | "sandbox" | "sandboxMode" | "createdActor">
    | undefined;
  context?: SessionWorkerPlacementContext;
  /** Effective agent runtime; Aurotrone (or unset) runs the native runner. */
  agentRuntime?: string;
}): Promise<SandboxToolPolicy | undefined> {
  const sandbox = resolvePreparedSandboxRuntimeStatus({
    cfg: params.cfg,
    agentId: params.agentId,
    sessionKey: params.sessionKey,
    preparedSessionEntry: params.sessionEntry ?? null,
  });
  if (sandbox.sandboxed) {
    return sandbox.toolPolicy;
  }
  const placement = params.context
    ? await readSessionWorkerPlacementAsync({
        context: params.context,
        sessionId: params.sessionEntry?.sessionId,
      })
    : undefined;
  if (!isActiveSandboxPlacementForSession(placement, params)) {
    return undefined;
  }
  // Matches createPlacementSandbox({ nativeTools }): the Gateway owns a native
  // placement turn and offers the Gateway-local tool surface.
  return !params.agentRuntime || params.agentRuntime === "aurotrone" ? {} : sandbox.toolPolicy;
}
