import type { EngineConnection } from "../infra/sql-connection.js";
import { extractSqliteTableSchema } from "../infra/sqlite-schema-sql.js";
import type { AurotroneStateDatabaseOptions } from "./aurotrone-state-db-contract.js";
import { runExistingAurotroneStateWriteTransaction } from "./aurotrone-state-db-existing-write.js";
import type { AurotroneStateLeaseContext } from "./aurotrone-state-lease-context.js";
import { getAurotroneDatabaseMaintenanceScope } from "./aurotrone-state-maintenance-context.js";
import { AUROTRONE_STATE_SCHEMA_SQL } from "./aurotrone-state-schema.js";

const existingAgentLeaseSchema = ["schema_meta", "state_leases", "agent_database_leases"]
  .map((table) =>
    extractSqliteTableSchema(AUROTRONE_STATE_SCHEMA_SQL, table, {
      endMarker: ") STRICT;",
      errorMessage: "Existing agent lease schema is unavailable.",
    }),
  )
  .join("\n");

export function withExistingAgentLeaseWrite<T>(
  maintenance: AurotroneStateLeaseContext,
  options: AurotroneStateDatabaseOptions,
  operation: (db: EngineConnection) => T,
): T {
  return runExistingAurotroneStateWriteTransaction(
    ({ db }) => {
      maintenance.assertOwnedInTransaction(db);
      const result = operation(db);
      maintenance.assertOwnedInTransaction(db);
      return result;
    },
    options,
    {
      operationLabel: "agent.database.maintenance.admission",
      schemaSql: existingAgentLeaseSchema,
      integrityCheck: getAurotroneDatabaseMaintenanceScope()?.sqliteIntegrityCheck,
      schemaCompatibility: { allowedMissingColumns: ["agent_database_leases.provenance"] },
    },
  );
}
