import { runSqliteReadSnapshotSync } from "../../infra/sqlite-transaction.js";
import { readAurotroneAgentDatabaseIdentity } from "../../state/aurotrone-agent-db-identity.js";
import type { AurotroneAgentReadOnlyDatabase } from "../../state/aurotrone-agent-db-readonly-open.js";
import { withScopedAurotroneAgentDatabaseReadOnly } from "../../state/aurotrone-agent-db-readonly-scope.js";
import { readSessionBranchSummaries } from "./session-accessor.sqlite-branch-summaries.js";
import type {
  SessionBranchSummaryReadRequest,
  SessionBranchSummaryReadResult,
} from "./session-accessor.sqlite-branches.js";
import { readSessionEntryIdentity } from "./session-accessor.sqlite-entry-read.js";
import { readSessionTranscriptHotWatermark } from "./session-accessor.sqlite-transcript-watermark-read.js";

export function readSessionBranchSnapshot(
  database: AurotroneAgentReadOnlyDatabase,
  request: Pick<SessionBranchSummaryReadRequest, "sessionKey" | "previous">,
): SessionBranchSummaryReadResult {
  return runSqliteReadSnapshotSync<SessionBranchSummaryReadResult>(
    database.db,
    () => {
      const databaseIdentity = readAurotroneAgentDatabaseIdentity(database).identity;
      const entry = readSessionEntryIdentity(database, request.sessionKey);
      if (!entry?.sessionId) {
        return { status: "missing-session" };
      }
      const watermark = readSessionTranscriptHotWatermark(database, entry.sessionId, {
        requireHot: true,
      });
      const previous = request.previous;
      const cached =
        previous?.source?.sessionId === entry.sessionId &&
        previous.source.databaseIdentity === databaseIdentity &&
        previous.generation === watermark.generation &&
        previous.maxSeq !== null &&
        watermark.maxSeq !== null &&
        previous.maxSeq <= watermark.maxSeq
          ? previous
          : undefined;
      const summaries =
        cached?.maxSeq === watermark.maxSeq
          ? cached
          : readSessionBranchSummaries(database, entry.sessionId, cached);
      return {
        status: "ok",
        source: { sessionId: entry.sessionId, databaseIdentity },
        ...watermark,
        appendSafe: summaries.appendSafe,
        branches: summaries.branches,
      };
    },
    { operationLabel: "session branch summaries read" },
  );
}

export function readSessionBranchSummariesInWorker(
  request: SessionBranchSummaryReadRequest,
): SessionBranchSummaryReadResult {
  const result = withScopedAurotroneAgentDatabaseReadOnly(
    (database) => readSessionBranchSnapshot(database, request),
    request.database,
  );
  return result.found ? result.value : { status: "missing-session" };
}
