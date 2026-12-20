import type { DatabaseSync } from "node:sqlite";
import type { AurotroneAgentDatabase } from "../state/aurotrone-agent-db.js";
import { admitSqliteSchema } from "./sqlite-schema-facts.js";
import { createSqliteWalReclamationResult } from "./sqlite-wal-reclamation.js";

export function createMigrationDatabaseHandle(
  database: DatabaseSync,
  agentId: string,
  pathname: string,
): AurotroneAgentDatabase {
  admitSqliteSchema(database);
  return {
    agentId,
    db: database,
    path: pathname,
    walMaintenance: {
      checkpoint: () => false,
      stop: async () => {},
      close: () => false,
      reclaimFreePages: createSqliteWalReclamationResult,
    },
  };
}
