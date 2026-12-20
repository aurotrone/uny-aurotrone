import { emitSessionLifecycleEvent } from "../../sessions/session-lifecycle-events.js";
import type { AurotroneAgentDatabase } from "../../state/aurotrone-agent-db-contract.js";
import { deferAurotroneAgentPostCommitPublication } from "../../state/aurotrone-agent-db.js";
import {
  assertLifecycleTargetSnapshotUnchanged,
  sqliteSessionEntriesEqual,
} from "./session-accessor.sqlite-entry-equality.js";
import {
  readLifecycleTargetSnapshot,
  writeSessionEntry,
} from "./session-accessor.sqlite-entry-store.js";
import { appendSessionResetBoundary } from "./session-accessor.sqlite-reset-boundary.js";
import { commitSessionCreationReceipt } from "./session-creation-receipts.js";
import { clearSessionParticipantToolGrants } from "./session-participant-tool-grants.js";
import { clearSessionPublicShare, resolveSessionPublicShare } from "./session-public-share.js";
import type { SessionResetCommit } from "./session-reset.types.js";

export function applySessionResetInDatabase(
  database: AurotroneAgentDatabase,
  input: SessionResetCommit,
  projection?: Parameters<typeof appendSessionResetBoundary>[4],
) {
  const snapshot = readLifecycleTargetSnapshot(database, input.target);
  assertLifecycleTargetSnapshotUnchanged(input.prepared, snapshot, "reset");
  const current = snapshot[0];
  const replaced = !sqliteSessionEntriesEqual(current?.entry, input.nextEntry);
  const progressCardReset = Boolean(
    input.resetBoundary &&
    current?.entry.sessionId &&
    replaced &&
    appendSessionResetBoundary(
      database,
      {
        agentId: input.agentId,
        path: database.path,
        sessionKey: current.sessionKey,
        sessionId: current.entry.sessionId,
      },
      current.entry,
      input.resetBoundary,
      projection,
    ),
  );
  const clearPublication = replaced && input.resetBoundary?.context === "clear";
  const nextEntry = clearPublication
    ? clearSessionParticipantToolGrants(clearSessionPublicShare(input.nextEntry))
    : input.nextEntry;
  const written = writeSessionEntry(database, input.target.canonicalKey, nextEntry, {
    previousEntry: current?.entry ?? null,
  });
  const publicShareRevoked = clearPublication && Boolean(resolveSessionPublicShare(current?.entry));
  if (publicShareRevoked) {
    deferAurotroneAgentPostCommitPublication(database, () => {
      emitSessionLifecycleEvent({
        agentId: input.agentId,
        sessionKey: input.target.canonicalKey,
        reason: "sharing",
      });
    });
  }
  if (input.creationOperation) {
    commitSessionCreationReceipt(
      database,
      input.creationOperation,
      input.target.canonicalKey,
      written,
    );
  }
  return { current, nextEntry, written, progressCardReset, publicShareRevoked };
}
