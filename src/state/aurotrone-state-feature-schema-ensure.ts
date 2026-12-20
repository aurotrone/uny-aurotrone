import { isPostgresSqlConnection } from "../infra/sql-connection.js";
import type { EngineConnection } from "../infra/sql-connection.js";
import { createSqliteSchemaEnsurer } from "../infra/sqlite-schema-ensure.js";
import { ensureStatePostgresFragment } from "./aurotrone-state-db-engine.js";
import {
  openAurotroneStateDatabase,
  runAurotroneStateWriteTransaction,
  type AurotroneStateDatabaseOptions,
} from "./aurotrone-state-db.js";
import { getAurotroneStateFeatureSchemaSql } from "./aurotrone-state-feature-schema.js";
import { withPostgresSchemaAdmissionRetry } from "./aurotrone-state-postgres-admission.js";

export function createAurotroneStateSchemaEnsurer(params: {
  table: string;
  additionalTables?: readonly string[];
  indexes?: readonly string[];
  endMarker?: string;
  operationLabel: string;
}): (options?: AurotroneStateDatabaseOptions) => void {
  const schema = getAurotroneStateFeatureSchemaSql(params.table, {
    endMarker: params.endMarker ?? "\n) STRICT;\n",
    errorMessage: `Canonical state schema markers are missing for ${params.table}`,
  });
  const ensure = createSqliteSchemaEnsurer(() => schema, {
    tables: [params.table, ...(params.additionalTables ?? [])],
    indexes: params.indexes,
  });
  return (options = {}) => {
    const { db } = openAurotroneStateDatabase(options);
    const runWrite = (install: (database: EngineConnection) => void) =>
      runAurotroneStateWriteTransaction(
        ({ db: txDb }) => {
          if (isPostgresSqlConnection(txDb)) {
            ensureStatePostgresFragment(txDb, params.table);
          } else {
            install(txDb);
          }
        },
        options,
        { operationLabel: params.operationLabel },
      );
    if (isPostgresSqlConnection(db)) {
      withPostgresSchemaAdmissionRetry(db, () => runWrite(ensure));
    } else {
      ensure(db, runWrite);
    }
  };
}
