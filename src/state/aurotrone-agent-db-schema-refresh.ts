import { isPostgresSqlConnection } from "../infra/sql-connection.js";
import {
  readSqliteDatabaseIntegrityVerification,
  settleSqliteDatabaseAdmissionPublication,
} from "../infra/sqlite-database-admission.js";
import { runSqliteIntegrityOperationSync } from "../infra/sqlite-integrity.js";
import { runSqliteSchemaReadSnapshotSync } from "../infra/sqlite-pinned-read-snapshot.js";
import {
  admitSqliteSchema,
  adoptSqliteSchemaFacts,
  getAdmittedSqliteSchemaFacts,
  runSqliteReadOperationSync,
} from "../infra/sqlite-schema-facts.js";
import { AgentDatabaseSchemaAdmissionChangedError } from "./agent-database-admission-error.js";
import { assertCanonicalSessionValidationSchema } from "./aurotrone-agent-canonical-validation-schema.js";
import type { AurotroneAgentDatabase } from "./aurotrone-agent-db-contract.js";
import { agentDatabaseIntegrityBeforeMutationSteps } from "./aurotrone-agent-db-schema-admission.js";
import {
  assertSupportedAgentSchemaVersion,
  assertCurrentAgentSchemaMetadata,
  assertCanonicalAgentPersistenceVersion,
  readExistingAgentSchemaMeta,
} from "./aurotrone-agent-db-schema-read.js";
import { ensureAurotroneAgentSchema } from "./aurotrone-agent-db-schema.js";
import {
  adoptAurotroneAgentDatabaseSchema,
  getAurotroneAgentDatabaseValidation,
  invalidateAurotroneAgentDatabaseSchema,
  invalidateAurotroneAgentDatabaseValidation,
  setAurotroneAgentDatabaseValidation,
} from "./aurotrone-agent-db-validation-cache.js";

export function refreshAurotroneAgentDatabaseSchema(
  database: AurotroneAgentDatabase,
  assertCurrent: () => void,
) {
  const { db, agentId, path: pathname } = database;
  assertCurrent();
  if (db.isTransaction) {
    throw new Error("Agent schema admission requires a settled writer");
  }
  if (isPostgresSqlConnection(db)) {
    const validation = getAurotroneAgentDatabaseValidation(database);
    if (!validation || !adoptAurotroneAgentDatabaseSchema(database)) {
      throw new Error("Agent PostgreSQL schema admission changed; reopen the database");
    }
    return validation;
  }
  try {
    const reused = runSqliteReadOperationSync(db, () => {
      assertSupportedAgentSchemaVersion(db, pathname);
      assertCurrentAgentSchemaMetadata(readExistingAgentSchemaMeta(db), agentId, pathname);
      const validation = getAurotroneAgentDatabaseValidation(database);
      return validation && adoptAurotroneAgentDatabaseSchema(database) ? validation : undefined;
    });
    if (reused) {
      return reused;
    }
    const verification = readSqliteDatabaseIntegrityVerification(db);
    const validation = getAurotroneAgentDatabaseValidation(database);
    invalidateAurotroneAgentDatabaseSchema(database);
    const convergence = runSqliteIntegrityOperationSync(
      agentDatabaseIntegrityBeforeMutationSteps(db, agentId, pathname, {
        runtimeAdmission: true,
        verification,
        reuseRuntimeIntegrity: Boolean(validation),
      }),
      assertCurrent,
    );
    assertCanonicalAgentPersistenceVersion(db, pathname);
    if (convergence) {
      ensureAurotroneAgentSchema(db, agentId, pathname);
    }
    const checkedSchema = runSqliteSchemaReadSnapshotSync(db, () => {
      admitSqliteSchema(db);
      assertCanonicalSessionValidationSchema(db);
      assertCurrent();
      return getAdmittedSqliteSchemaFacts(db);
    });
    if (!checkedSchema || !adoptSqliteSchemaFacts(db, checkedSchema)) {
      throw new AgentDatabaseSchemaAdmissionChangedError();
    }
    assertCurrent();
    const refreshed = setAurotroneAgentDatabaseValidation(database);
    if (!settleSqliteDatabaseAdmissionPublication(db)) {
      throw new Error("Agent schema publication requires a settled connection");
    }
    return refreshed;
  } catch (error) {
    invalidateAurotroneAgentDatabaseValidation(pathname, "a failed schema refresh");
    throw error;
  }
}
