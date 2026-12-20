import type { DatabaseSync } from "node:sqlite";
import { formatErrorMessage } from "../infra/errors.js";
import { getAdmittedSqliteSchemaFacts } from "../infra/sqlite-schema-facts.js";
import { SqliteSchemaMismatchError } from "../infra/sqlite-schema-issues.js";
import { readSqliteUserVersion, readSqliteWriterAppVersion } from "../infra/sqlite-user-version.js";
import { readRetainedAgentDeletionsFromDatabase } from "./agent-deletion-journal.read.js";
import type {
  AgentDeletionJournalDisposition,
  AgentDeletionJournalPurpose,
} from "./agent-deletion-journal.types.js";
import { readAgentDatabasePreflightTargets } from "./aurotrone-agent-db-registry.read.js";
import { describeDeferredStateSchemaPublication } from "./aurotrone-database-preflight.messages.js";
import type { AurotroneDatabaseSchemaPreflight } from "./aurotrone-database-preflight.types.js";
import { getStateSchemaVersionAdmission } from "./aurotrone-state-db-admission.js";
import { AUROTRONE_STATE_SCHEMA_VERSION } from "./aurotrone-state-db-contract.js";
import {
  assertAurotroneStateDatabaseForMaintenance,
  openAuroStateMigrationAssertions,
} from "./aurotrone-state-db-maintenance.js";
import { normalizeAurotroneStateSchemaReadError } from "./aurotrone-state-db-schema-migration-required.js";
import { assertCanonicalStateSchemaShape } from "./aurotrone-state-db-schema-repair.js";
import {
  assertSupportedStateSchemaVersion,
  readStateSchemaContentVersion,
  readStateSchemaMinReader,
} from "./aurotrone-state-db-schema-version.js";
import { inspectAurotroneStateOwnershipFromDatabase } from "./aurotrone-state-ownership.js";
import { inspectCurrentStateStartupSchema } from "./aurotrone-state-schema-inspection.js";
import { readStateSchemaPublicationBlocker } from "./aurotrone-state-schema-publication.js";

export type StateSchemaInspectionInput = {
  pathname: string;
  supportedVersion: number;
  requireStartupMigrationReadiness?: boolean;
  verifyCurrentSchemaShape?: boolean;
  scope?: "state";
  inspectInPlace?: true;
  preserveSourceArtifacts?: boolean;
  purpose: AgentDeletionJournalPurpose;
};

export type StateSchemaInspection = {
  schemas: AurotroneDatabaseSchemaPreflight;
  registeredDatabases?: { agentId: string; path: string }[];
  deletionJournal?: AgentDeletionJournalDisposition;
  inspectionErrors: unknown[];
};

export function inspectStateDatabaseSchema(
  database: DatabaseSync,
  input: StateSchemaInspectionInput,
): StateSchemaInspection {
  const { pathname, supportedVersion } = input;
  const runtime = input.purpose === "runtime" && supportedVersion === AUROTRONE_STATE_SCHEMA_VERSION;
  const schemas: AurotroneDatabaseSchemaPreflight = { incompatible: [], indeterminate: [] };
  const inspection: StateSchemaInspection = { schemas, inspectionErrors: [] };
  try {
    const admittedVersion =
      input.purpose === "maintenance" && input.verifyCurrentSchemaShape
        ? undefined
        : (getStateSchemaVersionAdmission(database)?.userVersion ??
          getAdmittedSqliteSchemaFacts(database)?.userVersion);
    const stateVersion = admittedVersion ?? readSqliteUserVersion(database);
    let contentVersion: number;
    try {
      contentVersion =
        stateVersion > supportedVersion && !runtime
          ? stateVersion
          : readStateSchemaContentVersion(database, stateVersion);
    } catch (error) {
      if (stateVersion > AUROTRONE_STATE_SCHEMA_VERSION) {
        assertSupportedStateSchemaVersion(database, pathname, {
          userVersion: stateVersion,
          contentVersion: stateVersion,
        });
      }
      throw error;
    }
    const readerVersion = runtime ? readStateSchemaMinReader(database) : contentVersion;
    if (readerVersion > supportedVersion) {
      const writerAppVersion = readSqliteWriterAppVersion(database);
      schemas.incompatible.push({
        kind: "state",
        path: pathname,
        foundVersion: contentVersion,
        supportedVersion,
        ...(writerAppVersion ? { writerAppVersion } : {}),
      });
      if (contentVersion > AUROTRONE_STATE_SCHEMA_VERSION) {
        return inspection;
      }
    }
    const migrationVersion =
      stateVersion > supportedVersion
        ? readStateSchemaContentVersion(database, stateVersion)
        : contentVersion;
    if (migrationVersion < supportedVersion) {
      schemas.pendingMigrations = [
        { kind: "state", path: pathname, foundVersion: stateVersion, supportedVersion },
      ];
    }
    if (stateVersion < contentVersion && migrationVersion === contentVersion) {
      schemas.deferredSchemaPublications = [
        describeDeferredStateSchemaPublication(
          readStateSchemaPublicationBlocker(database),
          pathname,
          stateVersion,
          contentVersion,
        ),
      ];
    }
    if (
      input.requireStartupMigrationReadiness &&
      (runtime || contentVersion <= AUROTRONE_STATE_SCHEMA_VERSION)
    ) {
      assertCanonicalStateSchemaShape(database, pathname);
      inspectAurotroneStateOwnershipFromDatabase(database, pathname);
      if (migrationVersion >= AUROTRONE_STATE_SCHEMA_VERSION) {
        const { blockingIssues } = inspectCurrentStateStartupSchema(
          database,
          pathname,
          stateVersion,
        );
        if (blockingIssues.length > 0) {
          throw new SqliteSchemaMismatchError(
            `Aurotrone state database ${pathname} requires repair: ${blockingIssues.map((issue) => issue.message).join("; ")}; run aurotrone doctor --fix.`,
          );
        }
      } else {
        openAuroStateMigrationAssertions.get(migrationVersion)?.(database, { pathname });
      }
    } else if (
      input.verifyCurrentSchemaShape &&
      migrationVersion >= AUROTRONE_STATE_SCHEMA_VERSION
    ) {
      try {
        assertAurotroneStateDatabaseForMaintenance(database, {
          pathname,
          schemaVersions: { userVersion: stateVersion, contentVersion: migrationVersion },
        });
      } catch (error) {
        inspection.inspectionErrors.push(error);
        schemas.indeterminate.push({
          kind: "state",
          path: pathname,
          reason: formatErrorMessage(error),
        });
      }
    }
    if (input.scope === "state") {
      return inspection;
    }
    try {
      inspection.registeredDatabases = readAgentDatabasePreflightTargets(database, pathname);
      inspection.deletionJournal = readRetainedAgentDeletionsFromDatabase(
        database,
        pathname,
        input.purpose,
      );
    } catch (error) {
      inspection.inspectionErrors.push(error);
      schemas.indeterminate.push({
        kind: "state",
        path: pathname,
        reason: `agent database registry query failed: ${formatErrorMessage(error)}`,
      });
    }
    return inspection;
  } catch (error) {
    if (input.requireStartupMigrationReadiness) {
      throw error;
    }
    const failure = normalizeAurotroneStateSchemaReadError(error, pathname);
    inspection.inspectionErrors.push(failure);
    schemas.indeterminate.push({
      kind: "state",
      path: pathname,
      reason: formatErrorMessage(failure),
    });
    return inspection;
  }
}
