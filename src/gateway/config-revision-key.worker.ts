import { executeSqliteQueryTakeFirstSync, getNodeSqliteKysely } from "../infra/kysely-sync.js";
import { getAdmittedSqliteSchemaFacts } from "../infra/sqlite-schema-facts.js";
import type {
  AurotroneStateDatabase,
  AurotroneStateDatabaseOptions,
} from "../state/aurotrone-state-db-contract.js";
import { ensureConfigRevisionKeySchema } from "../state/aurotrone-state-db-schema-additive.js";
import type { DB } from "../state/aurotrone-state-db.generated.js";
import { runAurotroneStateWriteTransaction } from "../state/aurotrone-state-db.js";

export function loadOrCreateConfigRevisionKeyInDatabase(
  database: AurotroneStateDatabase,
  candidateKey: Uint8Array,
  options: AurotroneStateDatabaseOptions,
): Uint8Array {
  const singleStatement =
    getAdmittedSqliteSchemaFacts(database.db)?.tables.has("config_revision_keys") === true;
  const stored = runAurotroneStateWriteTransaction(
    ({ db }) => {
      if (!singleStatement) {
        ensureConfigRevisionKeySchema(db);
      }
      return executeSqliteQueryTakeFirstSync(
        db,
        getNodeSqliteKysely<Pick<DB, "config_revision_keys">>(db)
          .insertInto("config_revision_keys")
          .values({ id: 1, hmac_key: candidateKey })
          .onConflict((conflict) =>
            conflict.column("id").doUpdateSet((eb) => ({
              hmac_key: eb.ref("config_revision_keys.hmac_key"),
            })),
          )
          .returning("hmac_key"),
      );
    },
    { ...options, database },
    {
      operationLabel: "gateway.config-revision-key.load",
      singleStatement: singleStatement ? true : undefined,
    },
  );
  if (!stored) {
    throw new Error("config revision key could not be created");
  }
  return stored.hmac_key;
}
