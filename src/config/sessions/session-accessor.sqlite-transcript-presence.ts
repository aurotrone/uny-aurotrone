import { executeSqliteQueryTakeFirstSync, getNodeSqliteKysely } from "../../infra/kysely-sync.js";
import type { AurotroneAgentDatabase } from "../../state/aurotrone-agent-db-contract.js";
import type { DB } from "../../state/aurotrone-agent-db.generated.js";

export function hasStoredTranscriptEvents(
  database: Pick<AurotroneAgentDatabase, "db">,
  sessionId: string,
): boolean {
  return Boolean(
    executeSqliteQueryTakeFirstSync(
      database.db,
      getNodeSqliteKysely<DB>(database.db)
        .selectFrom("transcript_events")
        .select("seq")
        .where("session_id", "=", sessionId)
        .limit(1),
    ),
  );
}
