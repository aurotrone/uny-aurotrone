import {
  executeSqliteQuerySync,
  executeSqliteQueryTakeFirstSync,
  getNodeSqliteKysely,
} from "../infra/kysely-sync.js";
import type { EngineConnection } from "../infra/sql-connection.js";
import {
  getSqliteDatabaseAdmission,
  publishSqliteDatabaseAdmission,
  type SqliteDatabaseAdmissionKey,
} from "../infra/sqlite-database-admission.js";
import { assertCanonicalSessionValidationSchema } from "./aurotrone-agent-canonical-validation-schema.js";
import { CANONICAL_READY_COLUMN_DEFINITION } from "./aurotrone-agent-db-additive-columns.js";
import { findAurotroneAgentDatabaseIdentity } from "./aurotrone-agent-db-identity.js";
import type { DB } from "./aurotrone-agent-db.generated.js";
import { ensureColumn, tableHasColumn } from "./aurotrone-state-db-schema-helpers.js";

type ReceiptDatabase = { db: EngineConnection; agentId: string };
const canonicalReceiptAdmission: SqliteDatabaseAdmissionKey<string | null> = {
  name: "agent.canonical-validation-receipt",
  lifetime: "process",
  schemaDependent: true,
  read: (value) => (value === null || typeof value === "string" ? value : undefined),
};

export function hasAurotroneAgentCanonicalValidationReceiptColumn(db: EngineConnection): boolean {
  const { tableName, columnName } = CANONICAL_READY_COLUMN_DEFINITION;
  return tableHasColumn(db, tableName, columnName);
}

function physicalReceipt(database: ReceiptDatabase): string | undefined {
  const physical = findAurotroneAgentDatabaseIdentity(database);
  if (!physical || typeof physical.identity !== "string") {
    return undefined;
  }
  return JSON.stringify([1, database.agentId, physical.identity, physical.birthtime]);
}

export function hasPersistedAurotroneAgentCanonicalValidation(database: ReceiptDatabase): boolean {
  const receipt = physicalReceipt(database);
  return (
    receipt !== undefined &&
    getSqliteDatabaseAdmission(database.db, canonicalReceiptAdmission) === receipt
  );
}

export function loadAurotroneAgentCanonicalValidationReceipt(
  database: ReceiptDatabase,
  observation?: { canonicalReady: string | null },
): boolean {
  const receipt = physicalReceipt(database);
  if (!receipt) {
    return false;
  }
  let persisted = getSqliteDatabaseAdmission(database.db, canonicalReceiptAdmission);
  if (persisted === undefined) {
    if (!hasAurotroneAgentCanonicalValidationReceiptColumn(database.db)) {
      return false;
    }
    assertCanonicalSessionValidationSchema(database.db);
    persisted = observation
      ? observation.canonicalReady
      : (executeSqliteQueryTakeFirstSync(
          database.db,
          getNodeSqliteKysely<Pick<DB, "session_key_contract">>(database.db)
            .selectFrom("session_key_contract")
            .select("canonical_ready")
            .where("id", "=", 1),
        )?.canonical_ready ?? null);
    publishSqliteDatabaseAdmission(database.db, canonicalReceiptAdmission, persisted);
  }
  return persisted === receipt;
}

export function recordAurotroneAgentCanonicalValidation(database: ReceiptDatabase): void {
  if (!database.db.isTransaction) {
    throw new Error("Canonical validation receipt requires write admission");
  }
  const receipt = physicalReceipt(database);
  if (!receipt) {
    throw new Error("Canonical validation database owner is no longer current");
  }
  assertCanonicalSessionValidationSchema(database.db);
  if (!hasAurotroneAgentCanonicalValidationReceiptColumn(database.db)) {
    const { tableName, columnName, dataType } = CANONICAL_READY_COLUMN_DEFINITION;
    ensureColumn(database.db, tableName, `${columnName} ${dataType}`);
  }
  executeSqliteQuerySync(
    database.db,
    getNodeSqliteKysely<Pick<DB, "session_key_contract">>(database.db)
      .updateTable("session_key_contract")
      .set({ canonical_ready: receipt })
      .where("id", "=", 1),
  );
  publishSqliteDatabaseAdmission(database.db, canonicalReceiptAdmission, receipt);
}

export function clearPersistedAurotroneAgentCanonicalValidation(database: ReceiptDatabase): void {
  if (!hasAurotroneAgentCanonicalValidationReceiptColumn(database.db)) {
    return;
  }
  executeSqliteQuerySync(
    database.db,
    getNodeSqliteKysely<Pick<DB, "session_key_contract">>(database.db)
      .updateTable("session_key_contract")
      .set({ canonical_ready: null })
      .where("id", "=", 1)
      .where("canonical_ready", "is not", null),
  );
  publishSqliteDatabaseAdmission(database.db, canonicalReceiptAdmission, null);
}
