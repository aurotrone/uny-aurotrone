import type { DB as AurotroneStateKyselyDatabase } from "../state/aurotrone-state-db.generated.js";
import { getNodeSqliteKysely } from "./kysely-sync.js";
import type { EngineConnection } from "./sql-connection.js";

type MeetingTranscriptMigrationDatabase = Pick<
  AurotroneStateKyselyDatabase,
  | "meeting_transcript_sessions"
  | "meeting_transcript_summaries"
  | "meeting_transcript_utterances"
  | "migration_runs"
  | "migration_sources"
>;

export function migrationDb(db: EngineConnection) {
  return getNodeSqliteKysely<MeetingTranscriptMigrationDatabase>(db);
}
