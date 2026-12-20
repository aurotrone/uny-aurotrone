import type { WorkboardSessionFacts } from "@aurotrone/workboard-contract";
import { resolveSessionAgentIdStrict } from "aurotrone/plugin-sdk/agent-scope-runtime";
import type { AurotronePluginToolContext } from "aurotrone/plugin-sdk/plugin-entry";
import { createSessionHistoryVisibilityGuard } from "aurotrone/plugin-sdk/session-visibility";

export async function resolveSessionsBoardToolReader(
  context: AurotronePluginToolContext,
): Promise<(row: WorkboardSessionFacts) => Promise<boolean>> {
  const config = context.getRuntimeConfig?.() ?? context.runtimeConfig ?? context.config;
  const requesterSessionKey = context.sessionKey?.trim();
  if (!config || !requesterSessionKey) {
    return async () => false;
  }
  const requesterAgentId = resolveSessionAgentIdStrict({
    config,
    sessionKey: requesterSessionKey,
    agentId: context.agentId,
  });
  const guard = await createSessionHistoryVisibilityGuard({
    config,
    requesterAgentId,
    requesterSessionKey,
    sandboxed: context.sandboxed,
  });
  return async (row) => (await guard.checkRow(row)).allowed;
}
