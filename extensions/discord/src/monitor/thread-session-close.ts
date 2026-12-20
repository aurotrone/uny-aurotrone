import { listAgentIds } from "aurotrone/plugin-sdk/agent-runtime";
import type { AurotroneConfig } from "aurotrone/plugin-sdk/config-contracts";
import {
  deleteSessionEntry,
  listSessionEntriesByKeyAsync,
  resolveStorePath,
} from "aurotrone/plugin-sdk/session-store-runtime";
import { normalizeOptionalLowercaseString } from "aurotrone/plugin-sdk/string-coerce-runtime";

export async function closeDiscordThreadSessions(params: {
  cfg: AurotroneConfig;
  threadId: string;
}): Promise<number> {
  const { cfg, threadId } = params;

  const normalizedThreadId = normalizeOptionalLowercaseString(threadId) ?? "";
  if (!normalizedThreadId) {
    return 0;
  }

  let resetCount = 0;

  for (const agentId of listAgentIds(cfg)) {
    const storePath = resolveStorePath(cfg.session?.store, { agentId });
    for (const { sessionKey, entry } of await listSessionEntriesByKeyAsync({
      agentId,
      storePath,
      keySelection: { kind: "segment", segment: normalizedThreadId },
    })) {
      const deleted = await deleteSessionEntry({
        archiveTranscript: true,
        expectedSessionId: entry.sessionId ?? null,
        expectedUpdatedAt: entry.updatedAt,
        sessionKey,
        storePath,
      });
      if (deleted) {
        resetCount += 1;
      }
    }
  }

  return resetCount;
}
