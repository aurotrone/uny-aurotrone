import type { DatabaseSync } from "node:sqlite";
import { isMainThread } from "node:worker_threads";
import { prepareClientCredentialMigration } from "../infra/client-credential-migration.js";
import type { ClientCredentialCustody } from "../infra/client-credential-store.js";
import { recordSqliteDatabaseIntegrity } from "../infra/sqlite-database-admission.js";
import { repairCanonicalSqliteIndexes } from "../infra/sqlite-index-schema.js";
import { getAdmittedSqliteSchemaFacts } from "../infra/sqlite-schema-facts.js";
import {
  hasNonStrictSqliteTables,
  migrateSqliteSchemaToStrictInTransaction,
} from "../infra/sqlite-strict.js";
import { getSqliteWorkerStateIntegrityAdmission } from "../infra/sqlite-worker-state-context.js";
import { StartupMaintenanceRequiredError } from "../infra/startup-maintenance-required.js";
import { withStateDatabaseSchemaMaintenance } from "../infra/state-database-maintenance.js";
import { migrateLegacyCronRunLogsToTaskRuns } from "../infra/state-migrations.cron-run-logs.js";
import { createSubsystemLogger } from "../logging/subsystem.js";
import { hasPreJournalStateSchema } from "./agent-deletion-journal-history.js";
import { publishStateRuntimeSchemaAdmission } from "./aurotrone-state-db-admission.js";
import { captureAurotroneStateIntegrityAdmission } from "./aurotrone-state-db-cache.js";
import {
  AUROTRONE_SQLITE_BUSY_TIMEOUT_MS,
  AUROTRONE_STATE_SCHEMA_VERSION,
  AUROTRONE_STATE_STRICT_SCHEMA_VERSION,
} from "./aurotrone-state-db-contract.js";
import {
  migrateCronDefaultStoreIdentity,
  resolveCronIdentityMigrationDefaultStoreKey,
} from "./aurotrone-state-db-cron-identity-migration.js";
import { assertExistingAurotroneStateRuntimeSchema } from "./aurotrone-state-db-existing-schema.js";
import {
  assertCurrentStateRuntimeSchema,
  assertNoLegacyStateRuntimeRepair,
  isAurotroneStateSchemaFastPathEligible,
} from "./aurotrone-state-db-fast-path.js";
import { migrateHistoricalStateImports } from "./aurotrone-state-db-historical-imports.js";
import type { StateDatabaseInitialization } from "./aurotrone-state-db-initialization.js";
import {
  assertAurotroneStateDatabaseForMaintenance,
  executeCanonicalStateSchema,
  getAurotroneStateReplaySchema,
  migrateBoundedStateSchema,
  resolveAurotroneStateCanonicalSchema,
  openAuroStateMigrationAssertions,
  runStateSchemaMigrationTransaction,
  versionedStateMigrations,
  writeCurrentStateSchemaMetadata,
} from "./aurotrone-state-db-maintenance.js";
import {
  ensureAdditiveStateColumns,
  ensureFirstUseAdditiveStateColumnsForStrictMigration,
} from "./aurotrone-state-db-schema-additive.js";
import { tableExists } from "./aurotrone-state-db-schema-helpers.js";
import { isExistingAurotroneStateSchema } from "./aurotrone-state-db-schema-policy.js";
import {
  assertCanonicalStateSchemaShape,
  dropLegacyStateTables,
  migrateAgentDatabaseRelativePaths,
  migrateWorkerPlacementExecutionModeSchema,
  repairLegacyGatewayRestartHandoffsForStrictMigration,
} from "./aurotrone-state-db-schema-repair.js";
import {
  createStateConfigMachineTable,
  migrateSingletonStateFoldInV12,
} from "./aurotrone-state-db-schema-v12-foldin.js";
import { migratePredicateColumnsV21 } from "./aurotrone-state-db-schema-v21-columns.js";
import {
  assertSupportedStateSchemaVersion,
  readStateSchemaContentVersion,
} from "./aurotrone-state-db-schema-version.js";
import { migrateSessionWatchCursorProvenance } from "./aurotrone-state-db-session-watch-migration.js";
import { isUninitializedNativeStartupDatabase } from "./aurotrone-state-db-startup-checkpoint.js";
import * as retirements from "./aurotrone-state-db-table-retirements.js";
import { describeAgentPathMigration, warnAgentPathMigration } from "./aurotrone-state-db.paths.js";
import { getAurotroneDatabaseMaintenanceScope } from "./aurotrone-state-maintenance-context.js";
import { assertAurotroneStateWriteAllowed } from "./aurotrone-state-ownership.js";
import { AUROTRONE_STATE_SCHEMA_SQL } from "./aurotrone-state-schema.js";
import { assertGatewayServiceSchemaMigrationAllowed } from "./aurotrone-state-service-installation.js";

const stateDbLog = createSubsystemLogger("state/db");

export function ensureAurotroneStateRuntimeSchema(
  db: DatabaseSync,
  pathname: string,
  env: NodeJS.ProcessEnv,
  initialization: StateDatabaseInitialization,
  busyTimeoutMs = AUROTRONE_SQLITE_BUSY_TIMEOUT_MS,
  initializeNativeOnly = false,
  legacyCronDefaultStoreKey?: string,
  credentialCustody?: ClientCredentialCustody | null,
): string[] {
  const integrity =
    getSqliteWorkerStateIntegrityAdmission() ??
    (isMainThread ? captureAurotroneStateIntegrityAdmission(pathname) : undefined);
  if (isExistingAurotroneStateSchema(pathname, db)) {
    assertExistingAurotroneStateRuntimeSchema(db, pathname, integrity);
    assertAurotroneStateWriteAllowed({ database: db, databasePath: pathname, env });
    return [];
  }
  try {
    if (isAurotroneStateSchemaFastPathEligible(db, pathname, integrity)) {
      assertAurotroneStateWriteAllowed({ database: db, databasePath: pathname, env });
      return [];
    }
  } catch (error) {
    if (
      !db.isOpen ||
      error instanceof StartupMaintenanceRequiredError ||
      readStateSchemaContentVersion(db) > AUROTRONE_STATE_SCHEMA_VERSION
    ) {
      throw error;
    }
  }

  return withStateDatabaseSchemaMaintenance({ databasePath: pathname, busyTimeoutMs }, () => {
    const now = Date.now();
    const retiredTableChanges: string[] = [];
    let runtimeReady = false;
    const applied = runStateSchemaMigrationTransaction(
      db,
      pathname,
      () => {
        assertAurotroneStateWriteAllowed({ database: db, databasePath: pathname, env });
        assertSupportedStateSchemaVersion(db, pathname);
        if (initializeNativeOnly && !isUninitializedNativeStartupDatabase(db)) {
          return [];
        }
        const previousVersion = readStateSchemaContentVersion(db);
        if (!getAurotroneDatabaseMaintenanceScope()?.ownsSchemaMaintenance) {
          assertGatewayServiceSchemaMigrationAllowed(
            pathname,
            previousVersion,
            AUROTRONE_STATE_SCHEMA_VERSION,
          );
        }
        if (previousVersion === 0 && !isUninitializedNativeStartupDatabase(db)) {
          throw new Error(
            "Unrecognized native bootstrap database; preserve it and run aurotrone doctor --fix.",
          );
        }
        if (previousVersion > 0) {
          assertCanonicalStateSchemaShape(db, pathname);
        }
        prepareClientCredentialMigration(db, {
          path: pathname,
          env,
          fromVersion: previousVersion,
          custody: credentialCustody,
        });
        const schema = getAdmittedSqliteSchemaFacts(db);
        if (previousVersion === 0 && schema?.tables.size === 0 && schema.views.size === 0) {
          createStateConfigMachineTable(db);
          executeCanonicalStateSchema(db, {
            includeVersionLazyAdditiveTables: true,
            includeAgentDeletionJournal:
              initialization.kind === "fresh" || initialization.nativeBootstrapEligible === true,
          });
          migrateCronDefaultStoreIdentity(db, {
            previousVersion,
            legacyDefaultStoreKey:
              legacyCronDefaultStoreKey ?? resolveCronIdentityMigrationDefaultStoreKey(env),
            fresh: true,
            nowMs: now,
          });
          writeCurrentStateSchemaMetadata(db, now);
          // A store this transaction created holds only canonical schema; there is nothing to verify.
          recordSqliteDatabaseIntegrity(db);
          runtimeReady = true;
          return [];
        }
        if (previousVersion === AUROTRONE_STATE_SCHEMA_VERSION) {
          assertNoLegacyStateRuntimeRepair(db, pathname);
          const indexes = repairCanonicalSqliteIndexes(db, pathname, AUROTRONE_STATE_SCHEMA_SQL, {
            allowMissingColumns: true,
            validateAfterRepair: () => {
              assertCanonicalStateSchemaShape(db, pathname);
              assertAurotroneStateDatabaseForMaintenance(db, { pathname });
            },
          });
          ensureAdditiveStateColumns(db, "runtime");
          assertCurrentStateRuntimeSchema(db, pathname);
          writeCurrentStateSchemaMetadata(db, now);
          runtimeReady = true;
          return indexes.length > 0
            ? [`Rebuilt canonical shared-state SQLite indexes (${indexes.length})`]
            : [];
        }

        openAuroStateMigrationAssertions.get(previousVersion)?.(db, { pathname });
        const boundedChanges = migrateBoundedStateSchema(db, previousVersion, {
          env,
          legacyCronDefaultStoreKey,
        });
        if (boundedChanges) {
          writeCurrentStateSchemaMetadata(db, now);
          assertCurrentStateRuntimeSchema(db, pathname);
          runtimeReady = true;
          return boundedChanges;
        }

        const historicalChanges = migrateHistoricalStateImports(db, previousVersion);
        const includeAgentDeletionJournal =
          tableExists(db, "agent_deletion_journal") ||
          hasPreJournalStateSchema(db) ||
          ((initialization.kind === "fresh" || initialization.nativeBootstrapEligible === true) &&
            isUninitializedNativeStartupDatabase(db));
        dropLegacyStateTables(db);
        const changes = retirements.runRetiredStateTableMigrations(db, previousVersion);
        retiredTableChanges.push(...changes);
        if (migrateSingletonStateFoldInV12(db, previousVersion)) {
          changes.push("Folded singleton state tables into config_machine_state (v12)");
        }
        if (migrateWorkerPlacementExecutionModeSchema(db, previousVersion)) {
          changes.push("Migrated cloud worker placements to execution modes");
        }
        const pathMigration = migrateAgentDatabaseRelativePaths(db, previousVersion, pathname);
        changes.push(...describeAgentPathMigration(pathMigration));
        if (migratePredicateColumnsV21(db, previousVersion)) {
          changes.push(
            "Derived meeting transcript selectors and bounded delivery retention columns (v21)",
          );
        }
        ensureAdditiveStateColumns(db, previousVersion < 20 ? "repair" : "runtime");
        for (const migration of versionedStateMigrations) {
          if (migration.migrate(db, previousVersion, { env, legacyCronDefaultStoreKey })) {
            changes.push(migration.applied);
          }
        }
        migrateSessionWatchCursorProvenance(db);
        assertCanonicalStateSchemaShape(db, pathname);
        executeCanonicalStateSchema(db, {
          includeVersionLazyAdditiveTables: true,
          includeAgentDeletionJournal,
        });
        migrateLegacyCronRunLogsToTaskRuns(db);
        if (
          previousVersion < AUROTRONE_STATE_STRICT_SCHEMA_VERSION &&
          hasNonStrictSqliteTables(db)
        ) {
          repairLegacyGatewayRestartHandoffsForStrictMigration(db);
          ensureFirstUseAdditiveStateColumnsForStrictMigration(db);
          const strict = migrateSqliteSchemaToStrictInTransaction(
            db,
            getAurotroneStateReplaySchema(db, {
              includeVersionLazyAdditiveTables: true,
              includeAgentDeletionJournal,
            }),
            { databaseLabel: pathname },
          );
          if (strict.migratedTables.length > 0) {
            changes.push(
              `Migrated shared state tables to SQLite STRICT typing (${strict.migratedTables.length})`,
            );
          }
        }
        repairCanonicalSqliteIndexes(db, pathname, resolveAurotroneStateCanonicalSchema(db));
        writeCurrentStateSchemaMetadata(db, now);
        assertAurotroneStateDatabaseForMaintenance(db, { pathname });
        runtimeReady = true;
        warnAgentPathMigration(stateDbLog, pathMigration, pathname);
        return [...historicalChanges, ...changes];
      },
      { busyTimeoutMs, databaseLabel: pathname, operationLabel: "state.schema.ensure" },
    );
    if (runtimeReady) {
      publishStateRuntimeSchemaAdmission(db, true);
    }
    retiredTableChanges.forEach(retirements.logRetiredStateTableMigration);
    return applied;
  });
}
