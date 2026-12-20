import type { DatabaseSync } from "node:sqlite";
import { readSqliteUserVersion } from "../infra/sqlite-user-version.js";
import { AUROTRONE_AGENT_SCHEMA_VERSION } from "./aurotrone-agent-db-contract.js";
import { readSqliteTableColumns } from "./aurotrone-agent-db-session-migrations.js";
import { backfillTranscriptMutationWatermarks } from "./aurotrone-agent-db-session-provenance.js";

export function migrateAurotroneAgentSchema(db: DatabaseSync): void {
  if (readSqliteUserVersion(db) >= AUROTRONE_AGENT_SCHEMA_VERSION) {
    return;
  }
  const columns = readSqliteTableColumns(db, "sessions");
  if (!columns) {
    return;
  }
  for (const [name, definition] of Object.entries({
    transcript_updated_at: "INTEGER DEFAULT NULL",
    transcript_observed_at: "INTEGER DEFAULT NULL",
    session_entry_provenance:
      "INTEGER NOT NULL DEFAULT 0 CHECK (session_entry_provenance IN (0, 1))",
    acp_owned: "INTEGER NOT NULL DEFAULT 0 CHECK (acp_owned IN (0, 1))",
    plugin_owner_id: "TEXT",
    hook_external_content_source:
      "TEXT CHECK (hook_external_content_source IS NULL OR hook_external_content_source IN ('gmail', 'webhook'))",
  })) {
    if (!columns.has(name)) {
      db.exec(`ALTER TABLE sessions ADD COLUMN ${name} ${definition};`);
    }
  }
  backfillTranscriptMutationWatermarks(db);
}
