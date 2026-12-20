import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { isPostgresSqlConnection } from "../infra/sql-connection.js";
import { withAurotroneTestState } from "../test-utils/aurotrone-test-state.js";
import type {
  AurotroneAgentDatabase,
  AurotroneAgentDatabaseOptions,
} from "./aurotrone-agent-db-contract.js";
import {
  getAurotroneAgentDatabaseValidation,
  invalidateAurotroneAgentDatabaseValidation,
} from "./aurotrone-agent-db-validation-cache.js";
import {
  closeAurotroneAgentDatabaseByPath,
  openAurotroneAgentDatabase,
} from "./aurotrone-agent-db.js";

type NativeAgentDatabase = AurotroneAgentDatabase & { db: DatabaseSync };

function assertNativeAgentDatabase(
  database: AurotroneAgentDatabase,
): asserts database is NativeAgentDatabase {
  if (isPostgresSqlConnection(database.db)) {
    throw new Error("Native validation fixture requires SQLite");
  }
}

export async function withReceiptFixture(
  populated: boolean,
  run: (
    database: NativeAgentDatabase,
    options: AurotroneAgentDatabaseOptions,
  ) => void | Promise<void>,
) {
  await withAurotroneTestState({ scenario: "minimal" }, async ({ env }) => {
    const options = { agentId: "main", env };
    let database = openAurotroneAgentDatabase(options);
    assertNativeAgentDatabase(database);
    if (populated) {
      database.db.exec(`INSERT INTO session_nodes
        (session_key, current_session_id, entry_json, updated_at)
        VALUES ('agent:main:existing', 'existing', '{"sessionId":"existing","updatedAt":1}', 1);
        UPDATE session_nodes SET entry_valid = 1;
        DELETE FROM session_canonical_validation_pending;`);
      invalidateAurotroneAgentDatabaseValidation(database.path, "a maintenance write");
      closeAurotroneAgentDatabaseByPath(database.path);
      database = openAurotroneAgentDatabase(options);
      assertNativeAgentDatabase(database);
    }
    await run(database, options);
  });
}

export function independentWorkerReceipt(database: AurotroneAgentDatabase) {
  const receipt = getAurotroneAgentDatabaseValidation(database);
  if (!receipt) {
    throw new Error("Expected physical validation receipt");
  }
  return {
    ...receipt,
    receiptId: randomUUID(),
    valid: receipt.valid.slice(0),
    revokedBy: receipt.revokedBy.slice(0),
    canonicalReady: receipt.canonicalReady.slice(0),
  };
}
