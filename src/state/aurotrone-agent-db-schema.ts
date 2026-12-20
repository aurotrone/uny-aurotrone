import type { DatabaseSync } from "node:sqlite";
import { migrateMemoryIndexSourcesIdentity } from "../../packages/memory-host-sdk/src/host/memory-schema.js";
import { setSqliteBusyTimeout } from "../infra/sqlite-busy-timeout.js";
import { revokeSqliteDatabaseAdmissions } from "../infra/sqlite-database-admission.js";
import { repairCanonicalSqliteIndexes } from "../infra/sqlite-index-schema.js";
import {
  assertSqliteIntegrity,
  runSqliteIntegrityOperationSync,
  type SqliteIntegrityOperation,
} from "../infra/sqlite-integrity.js";
import {
  admitSqliteSchema,
  getAdmittedSqliteSchemaFacts,
  invalidateSqliteSchemaFacts,
  isSqliteSchemaAdmissionCold,
} from "../infra/sqlite-schema-facts.js";
import { migrateSqliteSchemaToStrictInTransaction } from "../infra/sqlite-strict.js";
import { runSqliteImmediateTransactionSync } from "../infra/sqlite-transaction.js";
import { readSqliteUserVersion } from "../infra/sqlite-user-version.js";
import { configureSqlitePreSchemaPragmas } from "../infra/sqlite-wal.js";
import { createSubsystemLogger } from "../logging/subsystem.js";
import { normalizeAgentId } from "../routing/session-key.js";
import { assertAgentDeletionRecoveryAllowsMutation } from "./agent-deletion-journal-recovery.js";
import * as agentDeletion from "./agent-deletion-journal.js";
import {
  AGENT_ACTIVE_EVENT_FACTS_SCHEMA_VERSION,
  AGENT_ACTIVE_EVENT_FACTS_SQL,
} from "./aurotrone-agent-active-event-facts-schema.js";
import { ensureAurotroneAgentBoardSchemaInTransaction } from "./aurotrone-agent-board-schema.js";
import {
  ensureLegacySessionEntryValidityTriggers,
  migrateCanonicalSessionWriterValidation,
  seedCanonicalSessionValidationPending,
} from "./aurotrone-agent-canonical-validation-migration.js";
import {
  adoptCanonicalSessionValidationSchema,
  canonicalSessionValidationSchemaSql,
} from "./aurotrone-agent-canonical-validation-schema.js";
import { AGENT_COLD_ARCHIVE_CHUNKS_SQL } from "./aurotrone-agent-cold-archive-chunks-schema.js";
import { migrateAgentColdNavigationInTransaction } from "./aurotrone-agent-cold-navigation-schema.js";
import {
  AGENT_CREATION_OPERATIONS_SCHEMA_VERSION,
  AGENT_CREATION_OPERATIONS_SQL,
} from "./aurotrone-agent-creation-operations-schema.js";
import {
  AGENT_COLD_ARCHIVE_CHUNKS_SCHEMA_VERSION,
  AGENT_COLD_NAVIGATION_SCHEMA_VERSION,
  AGENT_INDEX_RETIREMENT_SCHEMA_VERSION,
  AGENT_MEDIA_SCHEMA_VERSION,
  AGENT_MEMORY_REVISION_SCHEMA_VERSION,
  AGENT_STORAGE_SCHEMA_VERSION,
  AGENT_JSON_PREDICATE_SCHEMA_VERSION,
  AGENT_OUTBOX_SEQUENCE_SCHEMA_VERSION,
  AGENT_WRITE_LAYOUT_SCHEMA_VERSION,
  AGENT_TRAJECTORY_STORAGE_SCHEMA_VERSION,
  CANONICAL_SESSION_VALIDATION_SCHEMA_VERSION,
  CANONICAL_SESSION_WRITER_VALIDATION_SCHEMA_VERSION,
  AUROTRONE_AGENT_SCHEMA_VERSION,
  type AurotroneAgentDatabaseOptions,
} from "./aurotrone-agent-db-contract.js";
import * as maintenanceAuthority from "./aurotrone-agent-db-lease.js";
import { migrateAurotroneAgentSchema } from "./aurotrone-agent-db-legacy-schema.js";
import * as maintenanceLease from "./aurotrone-agent-db-maintenance-authority.js";
import { persistAgentSchemaMetadata } from "./aurotrone-agent-db-metadata-write.js";
import { ensureAurotroneAgentDatabasePermissions } from "./aurotrone-agent-db-permissions.js";
import { registerAurotroneAgentDatabase } from "./aurotrone-agent-db-registry.js";
import {
  admitAurotroneAgentDatabaseSchema,
  agentDatabaseIntegrityBeforeMutationSteps,
} from "./aurotrone-agent-db-schema-admission.js";
import {
  getAurotroneAgentMigrationSchema,
  assertExistingAgentSchemaOwner,
  assertAurotroneAgentCurrentRuntimeSchema,
  assertAurotroneAgentSchemaContains,
  assertSupportedAgentSchemaVersion,
  assertAgentSchemaVersion,
  finishAgentSchemaMigration,
  hasPendingMemoryChunkMetadataMigration,
  migrateMemoryChunkMetadataSchema,
  migrateRetiredAgentStateLeaseSchema,
  ensureSessionKeyContractSchemaInTransaction,
  ensureSessionReactionsSchemaInTransaction,
  readExistingAgentSchemaMeta,
  repairAndAssertAurotroneAgentV14SchemaForMigration,
  repairAndAssertAurotroneAgentV16Validity,
} from "./aurotrone-agent-db-schema-helpers.js";
import { hasAgentDatabaseApplicationSchema } from "./aurotrone-agent-db-schema-read.js";
import {
  backfillSessionConversations,
  assertSupportedAgentMigrationSchemas,
  ensureSessionAdditiveColumns,
  ensureSessionEntryValidityProjection,
  migrateConversationDeliveryTargetColumn,
  migrateSessionAccessVersionSteps,
  migrateSessionCreatorNamespaces,
  migrateSessionTranscriptActiveProjection,
  migrateSessionTranscriptGenerations,
} from "./aurotrone-agent-db-session-migrations.js";
import { migrateSessionNodesAndWindows } from "./aurotrone-agent-db-session-nodes-migration.js";
import {
  isPersistentAurotroneAgentDatabasePath,
  resolveAurotroneAgentSqlitePath,
} from "./aurotrone-agent-db.paths.js";
import { AGENT_INDEX_RETIREMENT_SQL } from "./aurotrone-agent-index-retirement-migration.js";
import { migrateAgentJsonPredicatesInTransaction } from "./aurotrone-agent-json-predicate-schema.js";
import { AGENT_MEMORY_REVISION_SQL } from "./aurotrone-agent-memory-revision-migration.js";
import { migrateOutboxEnqueueSequenceInTransaction } from "./aurotrone-agent-outbox-sequence-migration.js";
import { migrateSessionParticipantsSchema } from "./aurotrone-agent-participants-migration.js";
import {
  AGENT_PENDING_INPUT_ENDINGS_SCHEMA_VERSION,
  migrateAgentPendingInputEndingsInTransaction,
} from "./aurotrone-agent-pending-input-endings-schema.js";
import { interruptHistoricalPendingInputs } from "./aurotrone-agent-pending-inputs-schema.js";
import { migrateSessionEntrySnapshotsInTransaction } from "./aurotrone-agent-session-snapshots-migration.js";
import {
  SESSION_ENTRY_SNAPSHOTS_SCHEMA_VERSION,
  withoutSessionEntrySnapshotsSchema,
} from "./aurotrone-agent-session-snapshots-schema.js";
import {
  hasSessionWindowOrphans,
  repairSessionWindowOrphans,
  sessionWindowOrphansBlockMigration,
} from "./aurotrone-agent-session-window-repair.js";
import { migrateAgentStorageInTransaction } from "./aurotrone-agent-storage-migration.js";
import { withLegacyAgentStorageSchema } from "./aurotrone-agent-storage-schema.js";
import {
  AGENT_TOOL_USAGE_SCHEMA_VERSION,
  AGENT_TOOL_USAGE_SQL,
} from "./aurotrone-agent-tool-usage-schema.js";
import {
  migrateAgentTrajectoryStorageInTransaction,
  withoutTrajectoryPayloadColumns,
} from "./aurotrone-agent-trajectory-storage-migration.js";
import { migrateAgentWriteLayoutInTransaction } from "./aurotrone-agent-write-layout-migration.js";
import { readAurotroneDatabaseQuarantineFailure } from "./aurotrone-quarantine-store.js";
import { agentReaderFloor } from "./aurotrone-schema-versions.js";
import { getAurotroneDatabaseMaintenanceScope } from "./aurotrone-state-db-async-lifecycle.js";
import { tableExists } from "./aurotrone-state-db-schema-helpers.js";
import { normalizeSqliteText } from "./aurotrone-state-db-schema-repair.js";
import {
  AUROTRONE_SQLITE_BUSY_TIMEOUT_MS,
  runAurotroneStateWriteTransaction,
} from "./aurotrone-state-db.js";
import { resolveSchemaMigrationIntegrityCheck } from "./schema-migration-backup-scope.js";
import { resolveSchemaMigrationIntegrityTables } from "./schema-migration-integrity-tables.js";

const agentDbLog = createSubsystemLogger("state/agent-db");

type AgentSchemaMutationGuard = <T>(run: () => T) => T;

function ensureAgentSchema(
  db: DatabaseSync,
  agentId: string,
  pathname: string,
  targetVersion = AUROTRONE_AGENT_SCHEMA_VERSION,
  withCommit: AgentSchemaMutationGuard = (run) => run(),
  onMigrationWarning?: (warning: string) => void,
  versionMigrationOnly = false,
  integrityCheck?: "quick" | "full",
): void {
  const warnings: string[] = [];
  const schemaSql = getAurotroneAgentMigrationSchema(targetVersion);
  const recordedVersion = readExistingAgentSchemaMeta(db)?.schemaVersion;
  if (
    typeof recordedVersion === "number" &&
    sessionWindowOrphansBlockMigration({
      foundVersion: recordedVersion,
      supportedVersion: targetVersion,
      versionMigrationOnly,
    }) &&
    hasSessionWindowOrphans(db)
  ) {
    // The migration validates session_windows; orphans move to a backup instead of blocking it.
    // Report the committed repair now: a later migration failure must not hide its backup.
    const changes = repairSessionWindowOrphans(
      db,
      pathname,
      () => {
        maintenanceLease.assertAgentDatabaseMaintenanceAuthority();
        assertExistingAgentSchemaOwner(readExistingAgentSchemaMeta(db), agentId, pathname);
      },
      integrityCheck !== undefined,
    );
    for (const change of changes) {
      const message = `Agent ${agentId}: ${change}`;
      agentDbLog.warn(message);
      onMigrationWarning?.(message);
    }
  }
  db.exec("PRAGMA foreign_keys = OFF; PRAGMA legacy_alter_table = OFF;");
  let created = false;
  try {
    const mutate = () => {
      invalidateSqliteSchemaFacts(db);
      const metadata = readExistingAgentSchemaMeta(db);
      assertExistingAgentSchemaOwner(metadata, agentId, pathname);
      const previousVersion = assertSupportedAgentSchemaVersion(db, pathname);
      const migration = {
        kind: "agent" as const,
        foundVersion: previousVersion,
        supportedVersion: targetVersion,
        versionMigrationOnly,
      };
      const checkRebuiltTables = integrityCheck !== undefined;
      const isEmptyDatabase = previousVersion === 0 && !hasAgentDatabaseApplicationSchema(db);
      const schemaMigration =
        previousVersion < targetVersion && (previousVersion > 0 || metadata !== null);
      const identityMigration = targetVersion >= 18 && schemaMigration;
      if (identityMigration && metadata?.schemaVersion !== previousVersion) {
        throw new Error(
          `Agent schema markers disagree for ${pathname}; stop the Gateway and preserve the state directory. Restore a verified backup into a fresh directory with aurotrone backup restore <archive.tar.gz> --target <fresh-directory>, or see https://docs.aurotrone.ai/cli/update/repair-and-recovery#agent-schema-markers-disagree.`,
        );
      }
      if (previousVersion > targetVersion) {
        if (targetVersion === AUROTRONE_AGENT_SCHEMA_VERSION) {
          assertAurotroneAgentCurrentRuntimeSchema(db, { agentId, pathname });
          return;
        }
        throw new Error(
          `Aurotrone agent database ${pathname} uses schema version ${previousVersion}; expected at most ${targetVersion} for this migration.`,
        );
      }
      if (!isEmptyDatabase && previousVersion < targetVersion) {
        assertSupportedAgentMigrationSchemas(db, pathname, previousVersion);
      }
      const assertMigration = () => {
        if (!schemaMigration) {
          return;
        }
        if (identityMigration) {
          maintenanceLease.assertAgentDatabaseMaintenanceAuthority();
        }
        getAurotroneDatabaseMaintenanceScope()?.assertAgentSchemaMigration({
          agentId,
          path: pathname,
          foundVersion: previousVersion,
          supportedVersion: targetVersion,
        });
      };
      assertMigration();
      if (previousVersion < targetVersion) {
        interruptHistoricalPendingInputs(db, previousVersion);
      }
      if (isEmptyDatabase && targetVersion === AUROTRONE_AGENT_SCHEMA_VERSION) {
        db.exec(schemaSql);
        db.exec(`PRAGMA user_version = ${targetVersion};`);
        persistAgentSchemaMetadata(
          db,
          agentId,
          targetVersion,
          agentReaderFloor(undefined, targetVersion),
        );
        created = true;
        return;
      }
      const crossesVersion = (version: number) =>
        !isEmptyDatabase && previousVersion < version && targetVersion >= version;
      const requiresCanonicalWriterMigration = crossesVersion(
        CANONICAL_SESSION_WRITER_VALIDATION_SCHEMA_VERSION,
      );
      const requiresStorageMigration = crossesVersion(AGENT_STORAGE_SCHEMA_VERSION);
      const requiresSnapshotMigration = crossesVersion(SESSION_ENTRY_SNAPSHOTS_SCHEMA_VERSION);
      const requiresTrajectoryMigration = crossesVersion(AGENT_TRAJECTORY_STORAGE_SCHEMA_VERSION);
      const trajectorySchemaSql = requiresTrajectoryMigration
        ? withoutTrajectoryPayloadColumns(schemaSql)
        : schemaSql;
      const storageSchemaSql = requiresSnapshotMigration
        ? withoutSessionEntrySnapshotsSchema(trajectorySchemaSql)
        : trajectorySchemaSql;
      const migrationSchemaSql = requiresStorageMigration
        ? withLegacyAgentStorageSchema(storageSchemaSql, previousVersion)
        : storageSchemaSql;
      const finishStorageMigration = () => {
        if (requiresStorageMigration) {
          migrateAgentStorageInTransaction(db, storageSchemaSql, previousVersion, warnings);
        }
        if (requiresSnapshotMigration) {
          migrateSessionEntrySnapshotsInTransaction(db);
        }
        if (requiresCanonicalWriterMigration) {
          migrateCanonicalSessionWriterValidation(db);
        }
        if (crossesVersion(AGENT_JSON_PREDICATE_SCHEMA_VERSION)) {
          migrateAgentJsonPredicatesInTransaction(db);
        }
        if (
          previousVersion < AGENT_OUTBOX_SEQUENCE_SCHEMA_VERSION &&
          targetVersion >= AGENT_OUTBOX_SEQUENCE_SCHEMA_VERSION
        ) {
          const elapsedMs = migrateOutboxEnqueueSequenceInTransaction(db);
          if (elapsedMs !== null) {
            agentDbLog.info("agent outbox enqueue sequence rebuilt", {
              agentId,
              pathname,
              elapsedMs,
            });
          }
        }
        if (crossesVersion(AGENT_WRITE_LAYOUT_SCHEMA_VERSION)) {
          migrateAgentWriteLayoutInTransaction(db);
        }
        if (crossesVersion(AGENT_INDEX_RETIREMENT_SCHEMA_VERSION)) {
          db.exec(AGENT_INDEX_RETIREMENT_SQL);
        }
        if (requiresTrajectoryMigration) {
          migrateAgentTrajectoryStorageInTransaction(db);
        }
        if (crossesVersion(AGENT_MEMORY_REVISION_SCHEMA_VERSION)) {
          db.exec(AGENT_MEMORY_REVISION_SQL);
        }
        if (crossesVersion(AGENT_COLD_ARCHIVE_CHUNKS_SCHEMA_VERSION)) {
          db.exec(AGENT_COLD_ARCHIVE_CHUNKS_SQL);
        }
        if (crossesVersion(AGENT_COLD_NAVIGATION_SCHEMA_VERSION)) {
          migrateAgentColdNavigationInTransaction(db);
        }
        if (crossesVersion(AGENT_CREATION_OPERATIONS_SCHEMA_VERSION)) {
          db.exec(AGENT_CREATION_OPERATIONS_SQL);
        }
        if (crossesVersion(AGENT_ACTIVE_EVENT_FACTS_SCHEMA_VERSION)) {
          db.exec(AGENT_ACTIVE_EVENT_FACTS_SQL);
        }
        if (crossesVersion(AGENT_TOOL_USAGE_SCHEMA_VERSION)) {
          db.exec(AGENT_TOOL_USAGE_SQL);
        }
        if (crossesVersion(AGENT_PENDING_INPUT_ENDINGS_SCHEMA_VERSION)) {
          migrateAgentPendingInputEndingsInTransaction(db);
        }
        migrateSessionAccessVersionSteps(db, crossesVersion);
        if (previousVersion < CANONICAL_SESSION_WRITER_VALIDATION_SCHEMA_VERSION) {
          repairCanonicalSqliteIndexes(db, pathname, schemaSql, { checkRebuiltTables });
        }
        finishAgentSchemaMigration(
          db,
          agentId,
          pathname,
          targetVersion,
          schemaSql,
          identityMigration,
          assertMigration,
          {
            // A requested check verifies the tables this migration rewrote.
            tables:
              schemaMigration && integrityCheck
                ? resolveSchemaMigrationIntegrityTables(migration)
                : undefined,
            foreignKeyTables:
              identityMigration && integrityCheck !== "full" && previousVersion > 0
                ? resolveSchemaMigrationIntegrityTables(migration).filter((table) =>
                    tableExists(db, table),
                  )
                : undefined,
          },
        );
      };
      if (
        previousVersion >= CANONICAL_SESSION_WRITER_VALIDATION_SCHEMA_VERSION &&
        previousVersion < targetVersion
      ) {
        assertAgentSchemaVersion(
          db,
          { agentId, pathname, version: previousVersion },
          getAurotroneAgentMigrationSchema(previousVersion),
        );
        if (!versionMigrationOnly) {
          ensureSessionAdditiveColumns(db);
        }
        finishStorageMigration();
        return;
      }
      if (
        previousVersion < targetVersion &&
        previousVersion >= CANONICAL_SESSION_VALIDATION_SCHEMA_VERSION - 1 &&
        previousVersion < CANONICAL_SESSION_WRITER_VALIDATION_SCHEMA_VERSION &&
        targetVersion >= CANONICAL_SESSION_VALIDATION_SCHEMA_VERSION
      ) {
        if (previousVersion >= CANONICAL_SESSION_VALIDATION_SCHEMA_VERSION) {
          migrateRetiredAgentStateLeaseSchema(db, pathname, targetVersion);
          ensureSessionAdditiveColumns(db);
          ensureSessionEntryValidityProjection(db);
          ensureLegacySessionEntryValidityTriggers(db);
          ensureSessionKeyContractSchemaInTransaction(db);
          if (hasPendingMemoryChunkMetadataMigration(db)) {
            migrateMemoryChunkMetadataSchema(db);
          }
        }
        const previousSchema = getAurotroneAgentMigrationSchema(previousVersion);
        repairCanonicalSqliteIndexes(db, pathname, previousSchema, { checkRebuiltTables });
        assertAgentSchemaVersion(
          db,
          { agentId, pathname, version: previousVersion },
          previousSchema,
        );
        if (previousVersion < CANONICAL_SESSION_VALIDATION_SCHEMA_VERSION) {
          db.exec(canonicalSessionValidationSchemaSql(migrationSchemaSql));
          if (!requiresCanonicalWriterMigration) {
            seedCanonicalSessionValidationPending(db);
          }
        }
        finishStorageMigration();
        return;
      }
      if (previousVersion === AGENT_MEDIA_SCHEMA_VERSION) {
        ensureSessionAdditiveColumns(db);
        ensureLegacySessionEntryValidityTriggers(db);
        if (integrityCheck) {
          assertSqliteIntegrity(
            db,
            pathname,
            resolveSchemaMigrationIntegrityCheck(migration, integrityCheck),
          );
        }
        migrateMemoryChunkMetadataSchema(db);
        assertAurotroneAgentSchemaContains(
          db,
          pathname,
          getAurotroneAgentMigrationSchema(previousVersion),
          "legacy",
          true,
        );
      }
      migrateRetiredAgentStateLeaseSchema(db, pathname, targetVersion);
      if (previousVersion === targetVersion) {
        ensureSessionAdditiveColumns(db);
        ensureSessionEntryValidityProjection(db);
        ensureSessionKeyContractSchemaInTransaction(db);
        ensureSessionReactionsSchemaInTransaction(db);
        if (hasPendingMemoryChunkMetadataMigration(db)) {
          migrateMemoryChunkMetadataSchema(db);
          db.exec(schemaSql);
        }
        repairCanonicalSqliteIndexes(db, pathname, schemaSql, { checkRebuiltTables });
        if (previousVersion === 16) {
          repairAndAssertAurotroneAgentV16Validity(db, pathname, schemaSql);
        }
        persistAgentSchemaMetadata(
          db,
          agentId,
          targetVersion,
          agentReaderFloor(
            { version: previousVersion, minReader: metadata?.minReader },
            targetVersion,
          ),
        );
        assertAgentSchemaVersion(db, { agentId, pathname, version: targetVersion }, schemaSql);
        maintenanceAuthority.assertAgentDatabaseMaintenanceAuthorityIfPresent();
        return;
      } else if (previousVersion === 14) {
        repairAndAssertAurotroneAgentV14SchemaForMigration(db, { agentId, pathname });
      }
      maintenanceAuthority.renewAgentDatabaseMaintenanceAuthorityIfPresent();
      migrateMemoryIndexSourcesIdentity(db);
      migrateAurotroneAgentSchema(db);
      migrateConversationDeliveryTargetColumn(db);
      if (previousVersion < 11) {
        backfillSessionConversations(db);
      }
      migrateSessionNodesAndWindows(db, previousVersion);
      maintenanceAuthority.renewAgentDatabaseMaintenanceAuthorityIfPresent();
      ensureSessionAdditiveColumns(db);
      if (targetVersion >= 18 && previousVersion < 18) {
        migrateSessionParticipantsSchema(db, pathname);
      }
      if (targetVersion >= 19) {
        migrateSessionCreatorNamespaces(db, previousVersion);
      }
      ensureSessionEntryValidityProjection(db);
      maintenanceAuthority.renewAgentDatabaseMaintenanceAuthorityIfPresent();
      db.exec(migrationSchemaSql);
      if (previousVersion !== AGENT_MEDIA_SCHEMA_VERSION) {
        migrateMemoryChunkMetadataSchema(db);
      }
      if (previousVersion < targetVersion) {
        ensureAurotroneAgentBoardSchemaInTransaction(db);
      }
      migrateSessionTranscriptGenerations(db, previousVersion);
      migrateSessionTranscriptActiveProjection(db, previousVersion);
      if (previousVersion < 11) {
        migrateSqliteSchemaToStrictInTransaction(db, migrationSchemaSql, {
          databaseLabel: pathname,
          integrityCheck,
        });
      }
      if (
        previousVersion < CANONICAL_SESSION_VALIDATION_SCHEMA_VERSION &&
        targetVersion >= CANONICAL_SESSION_VALIDATION_SCHEMA_VERSION &&
        !requiresCanonicalWriterMigration
      ) {
        seedCanonicalSessionValidationPending(db);
      }
      finishStorageMigration();
    };
    runSqliteImmediateTransactionSync(db, mutate, {
      databaseLabel: pathname,
      operationLabel: "agent.schema.ensure",
      withCommit,
    });
  } finally {
    if (db.isOpen) {
      db.exec("PRAGMA foreign_keys = ON;");
    }
  }
  if (created && (isSqliteSchemaAdmissionCold(db) || getAdmittedSqliteSchemaFacts(db))) {
    admitSqliteSchema(db);
    adoptCanonicalSessionValidationSchema(db);
  }
  for (const warning of warnings) {
    const message = `Agent ${agentId}: ${warning}`;
    agentDbLog.warn(message);
    onMigrationWarning?.(message);
  }
}

export function ensureAurotroneAgentDatabaseSchema(
  db: DatabaseSync,
  options: Parameters<typeof ensureAurotroneAgentDatabaseSchemaSteps>[1],
): void {
  runSqliteIntegrityOperationSync(ensureAurotroneAgentDatabaseSchemaSteps(db, options));
}

export function* ensureAurotroneAgentDatabaseSchemaSteps(
  db: DatabaseSync,
  options: AurotroneAgentDatabaseOptions & {
    register?: boolean;
    onMigrationWarning?: (warning: string) => void;
    versionMigrationOnly?: boolean;
    integrityCheck?: "quick" | "full";
  },
): SqliteIntegrityOperation<void> {
  const agentId = normalizeAgentId(options.agentId);
  const databaseOptions = { ...options, agentId };
  const pathname = db.location() ?? resolveAurotroneAgentSqlitePath(databaseOptions);
  if (!options.versionMigrationOnly) {
    revokeSqliteDatabaseAdmissions(db);
  }
  const foundVersion = readSqliteUserVersion(db);
  // Without a requested check, a store recorded as damaged waits for checked Doctor recovery
  // before any migration write, including text normalization.
  const quarantined =
    !options.integrityCheck &&
    foundVersion > 0 &&
    foundVersion < AUROTRONE_AGENT_SCHEMA_VERSION &&
    readAurotroneDatabaseQuarantineFailure("agent", pathname, {
      env: databaseOptions.env,
      fresh: true,
    });
  if (quarantined) {
    throw quarantined;
  }
  if (
    getAurotroneDatabaseMaintenanceScope()?.ownsSchemaMaintenance &&
    maintenanceLease.agentDatabaseMaintenanceAuthority.getStore()
  ) {
    const normalizationVersion = readSqliteUserVersion(db);
    if (normalizationVersion > 0 && normalizationVersion < AUROTRONE_AGENT_SCHEMA_VERSION) {
      maintenanceLease.assertAgentDatabaseMaintenanceAuthority();
      normalizeSqliteText(db);
    }
  }
  assertExistingAgentSchemaOwner(readExistingAgentSchemaMeta(db), agentId, pathname);
  const version = assertSupportedAgentSchemaVersion(db, pathname);
  if (version < AUROTRONE_AGENT_SCHEMA_VERSION) {
    assertSupportedAgentMigrationSchemas(db, pathname, version);
  }
  const deletionFence =
    databaseOptions.register === true &&
    isPersistentAurotroneAgentDatabasePath(pathname, databaseOptions.env)
      ? agentDeletion.prepareAgentDeletionPathFence(
          { agentId, path: pathname },
          { env: databaseOptions.env },
          "maintenance",
        )
      : undefined;
  const withRegistrationFence = <T>(run: () => T): T => {
    if (!deletionFence) {
      return run();
    }
    return runAurotroneStateWriteTransaction(
      (database) => {
        const leaseFence = maintenanceLease.agentDatabaseMaintenanceAuthority
          .getStore()
          ?.authority.holdWriteFence?.(database.db);
        assertAgentDeletionRecoveryAllowsMutation(database, pathname);
        agentDeletion.assertAgentDeletionPathFence(database, deletionFence);
        const result = run();
        const warning = leaseFence?.renew();
        if (warning) {
          const message = `Agent ${agentId}: ${warning}`;
          agentDbLog.warn(message);
          options.onMigrationWarning?.(message);
        }
        return result;
      },
      { env: databaseOptions.env, initializationAgentPaths: [pathname] },
    );
  };
  withRegistrationFence(() => undefined);
  if (db.location() && !options.versionMigrationOnly) {
    maintenanceAuthority.invalidateAurotroneAgentDatabaseIntegrityBeforeMutation(pathname);
  }
  ensureAurotroneAgentDatabasePermissions(pathname, databaseOptions);
  setSqliteBusyTimeout(db, AUROTRONE_SQLITE_BUSY_TIMEOUT_MS);
  assertSupportedAgentSchemaVersion(db, pathname);
  assertExistingAgentSchemaOwner(readExistingAgentSchemaMeta(db), agentId, pathname);
  const withIntegrityMutation: AgentSchemaMutationGuard = (run) =>
    deletionFence
      ? runSqliteImmediateTransactionSync(db, run, {
          databaseLabel: pathname,
          operationLabel: "agent.schema.integrity",
          withCommit: withRegistrationFence,
        })
      : run();
  if (!options.versionMigrationOnly && readSqliteUserVersion(db) !== AGENT_MEDIA_SCHEMA_VERSION) {
    const integrity = agentDatabaseIntegrityBeforeMutationSteps(db, agentId, pathname, {
      integrityCheck: options.integrityCheck,
    });
    try {
      let step = withIntegrityMutation(() => integrity.next());
      while (!step.done) {
        let failure: { error: unknown } | undefined;
        try {
          yield step.value;
        } catch (error) {
          failure = { error };
        }
        step = withIntegrityMutation(() =>
          failure ? integrity.throw(failure.error) : integrity.next(),
        );
      }
    } finally {
      integrity.return(false);
    }
  }
  configureSqlitePreSchemaPragmas(db, { busyTimeoutMs: AUROTRONE_SQLITE_BUSY_TIMEOUT_MS });
  ensureAgentSchema(
    db,
    agentId,
    pathname,
    AUROTRONE_AGENT_SCHEMA_VERSION,
    withRegistrationFence,
    options.onMigrationWarning,
    options.versionMigrationOnly,
    options.integrityCheck,
  );
  if (options.versionMigrationOnly) {
    return;
  }
  ensureAurotroneAgentDatabasePermissions(pathname, databaseOptions);
  const admittedDb = admitAurotroneAgentDatabaseSchema(db, { agentId, path: pathname });
  if (databaseOptions.register === true) {
    registerAurotroneAgentDatabase({
      agentId,
      path: pathname,
      env: options.env,
      admittedDb,
      schemaVersion: readSqliteUserVersion(db),
    });
  }
}

export { ensureAgentSchema as ensureAurotroneAgentSchema };
