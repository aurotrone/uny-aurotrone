import { existsSync } from "node:fs";
import type { DatabaseSync } from "node:sqlite";
import { decideDoctorPendingFromLiveStores } from "../commands/doctor-live-store-pending.js";
import type { DoctorMaintenancePending } from "../commands/doctor-maintenance-pending.js";
import { resolveClientCredentialStorePath } from "../infra/client-credential-paths.js";
import { hasClientCredentialStoreRecoveryWork } from "../infra/client-credential-recovery-plan.js";
import { openNodeSqliteDatabase } from "../infra/node-sqlite.js";
import { findCanonicalSqliteIndexDrift } from "../infra/sqlite-index-schema.js";
import {
  assertSqliteSchemaTablesPresent,
  collectSqliteSchemaIssues,
  createSqliteTableContractReader,
  getCanonicalSqliteTableNames,
} from "../infra/sqlite-schema-contract.js";
import { readMainTableList } from "../infra/sqlite-strict.js";
import { readSqliteUserVersion } from "../infra/sqlite-user-version.js";
import { hasLegacyCronRunLogs } from "../infra/state-legacy-cron-presence.js";
import { hasPreJournalStateSchema } from "./agent-deletion-journal-history.js";
import { hasAurotroneDatabaseQuarantineClearWork } from "./aurotrone-quarantine-store.js";
import { AURO_FIRST_USE_ADDITIVE_STATE_COLUMN_DEFINITIONS } from "./aurotrone-state-db-additive-columns.js";
import { hasCanonicalAuditEventsSchema } from "./aurotrone-state-db-audit-migration.js";
import {
  DOCTOR_OWNED_STATE_TABLES,
  LAZY_ADDITIVE_STATE_TABLES,
  AUROTRONE_STATE_SCHEMA_VERSION,
} from "./aurotrone-state-db-contract.js";
import { hasDanglingSkillWorkshopCollectionReviewIndex } from "./aurotrone-state-db-doctor-schema.js";
import { isStatePostgres } from "./aurotrone-state-db-engine.js";
import { assertCurrentStateRuntimeSchema } from "./aurotrone-state-db-fast-path.js";
import { hasHistoricalImageReserveSnapshots } from "./aurotrone-state-db-image-snapshot-migration.js";
import {
  hasAcpReplayEstimatedBytesWork,
  hasCronJobProjectionWork,
  hasDeliveryQueueBackfillWork,
  hasLegacySubagentExecutionPayloadWork,
  hasLegacySubagentRetainedResultWork,
  hasOperatorApprovalResolutionRefWork,
} from "./aurotrone-state-db-legacy-backfills.js";
import { resolveAurotroneStateCanonicalSchema } from "./aurotrone-state-db-maintenance.js";
import { detectOperatorApprovalSchemaMigration } from "./aurotrone-state-db-operator-approval-migration.js";
import { hasAurotroneStatePermissionDrift } from "./aurotrone-state-db-permissions.js";
import {
  classifyStateDatabaseIntegrity,
  hasRecordedStateDatabaseDamage,
} from "./aurotrone-state-db-repair-pending.js";
import { hasAdditiveStateSchemaRepairWork } from "./aurotrone-state-db-schema-additive.js";
import { tableExists } from "./aurotrone-state-db-schema-helpers.js";
import {
  assertCanonicalAgentDatabasesPrimaryKey,
  assertCanonicalStateSchemaShape,
  LEGACY_STATE_TABLES,
} from "./aurotrone-state-db-schema-repair.js";
import { needsPublicationDraftMigration } from "./aurotrone-state-db-schema-v28-publication.js";
import { readStateSchemaContentVersion } from "./aurotrone-state-db-schema-version.js";
import { needsSessionWatchCursorProvenanceMigration } from "./aurotrone-state-db-session-watch-migration.js";
import { hasOrphanTaskDeliveryRows } from "./aurotrone-state-db-task-delivery-recovery-preservation.js";
import { resolveDatabasePath, resolveQuarantineStorePath } from "./aurotrone-state-db.paths.js";
import { hasCurrentStateSchemaVersionWork } from "./aurotrone-state-schema-publication.js";
import { getAurotroneStateRuntimeSchema } from "./aurotrone-state-schema-runtime.js";
import { AUROTRONE_STATE_SCHEMA_SQL } from "./aurotrone-state-schema.js";
import { resolveSchemaMigrationIntegrityCheck } from "./schema-migration-backup-scope.js";

type PlanRead = {
  db: DatabaseSync;
  pathname: string;
  env: NodeJS.ProcessEnv;
  /** Unset for automatic callers, which never scan live shared state. */
  integrityCheck?: "quick" | "full";
  now: number;
};

function refuses(assertion: () => void): boolean {
  try {
    assertion();
    return false;
  } catch {
    return true;
  }
}

const STATE_SCHEMA_REPAIR_CONDITIONS: ReadonlyArray<{
  id: string;
  work(read: PlanRead): boolean;
}> = [
  {
    id: "registry-key",
    work: ({ db, pathname }) =>
      refuses(() => assertCanonicalAgentDatabasesPrimaryKey(db, pathname)),
  },
  {
    id: "schema-version",
    work: ({ db }) =>
      readSqliteUserVersion(db) !== AUROTRONE_STATE_SCHEMA_VERSION ||
      readStateSchemaContentVersion(db) !== AUROTRONE_STATE_SCHEMA_VERSION ||
      hasCurrentStateSchemaVersionWork(db),
  },
  {
    id: "integrity",
    work: ({ db, pathname, integrityCheck }) =>
      integrityCheck !== undefined &&
      classifyStateDatabaseIntegrity(
        db,
        pathname,
        resolveSchemaMigrationIntegrityCheck(
          {
            kind: "state",
            foundVersion: AUROTRONE_STATE_SCHEMA_VERSION,
            supportedVersion: AUROTRONE_STATE_SCHEMA_VERSION,
          },
          integrityCheck,
        ),
      ) !== "verified",
  },
  {
    id: "quarantine-store",
    work: ({ pathname, env }) => hasAurotroneDatabaseQuarantineClearWork(pathname, env),
  },
  { id: "orphan-task-delivery", work: ({ db }) => hasOrphanTaskDeliveryRows(db) },
  {
    id: "client-credentials",
    work: ({ db, pathname, env }) =>
      hasClientCredentialStoreRecoveryWork(db, { path: pathname, env }),
  },
  { id: "historical-image-snapshots", work: ({ db }) => hasHistoricalImageReserveSnapshots(db) },
  {
    id: "required-tables",
    work: ({ db, pathname }) =>
      refuses(() =>
        assertSqliteSchemaTablesPresent(db, pathname, AUROTRONE_STATE_SCHEMA_SQL, {
          allowedMissingTables: [...LAZY_ADDITIVE_STATE_TABLES, ...DOCTOR_OWNED_STATE_TABLES],
        }),
      ),
  },
  {
    id: "legacy-tables",
    work: ({ db }) => LEGACY_STATE_TABLES.some((table) => tableExists(db, table)),
  },
  {
    id: "audit-and-approval-schema",
    work: ({ db, pathname }) =>
      !hasCanonicalAuditEventsSchema(db) ||
      detectOperatorApprovalSchemaMigration(db, pathname).length > 0 ||
      refuses(() => assertCanonicalStateSchemaShape(db, pathname)),
  },
  {
    id: "session-watch",
    work: ({ db }) => needsSessionWatchCursorProvenanceMigration(db, AUROTRONE_STATE_SCHEMA_VERSION),
  },
  { id: "publication-drafts", work: ({ db }) => needsPublicationDraftMigration(db) },
  { id: "additive-schema", work: ({ db }) => hasAdditiveStateSchemaRepairWork(db) },
  { id: "acp-replay-accounting", work: ({ db }) => hasAcpReplayEstimatedBytesWork(db) },
  { id: "cron-job-projection", work: ({ db }) => hasCronJobProjectionWork(db) },
  { id: "delivery-queue", work: ({ db, now }) => hasDeliveryQueueBackfillWork(db, now) },
  {
    id: "subagent-runs",
    work: ({ db }) =>
      hasLegacySubagentExecutionPayloadWork(db) || hasLegacySubagentRetainedResultWork(db),
  },
  { id: "operator-approval-refs", work: ({ db }) => hasOperatorApprovalResolutionRefWork(db) },
  { id: "legacy-cron-run-logs", work: ({ db }) => hasLegacyCronRunLogs(db) },
  {
    id: "canonical-catalog",
    work: ({ db }) => {
      const runtimeSchema = getAurotroneStateRuntimeSchema({
        includeVersionLazyAdditiveTables: false,
        includeAgentDeletionJournal: true,
      });
      const tables = new Map(readMainTableList(db).map((row) => [row.name, row]));
      const journalOptional = !hasPreJournalStateSchema(db);
      return (
        getCanonicalSqliteTableNames(runtimeSchema).some((name) => {
          const table = tables.get(name);
          return table
            ? Number(table.strict) !== 1
            : !(journalOptional && DOCTOR_OWNED_STATE_TABLES.some((owned) => owned === name));
        }) ||
        collectSqliteSchemaIssues(db, resolveAurotroneStateCanonicalSchema(db), {
          allowedMissingTables: [
            ...LAZY_ADDITIVE_STATE_TABLES,
            ...(journalOptional ? DOCTOR_OWNED_STATE_TABLES : []),
          ],
          allowedMissingColumns: AURO_FIRST_USE_ADDITIVE_STATE_COLUMN_DEFINITIONS.map(
            ({ tableName, columnName }) => `${tableName}.${columnName}`,
          ),
        }).length > 0
      );
    },
  },
  {
    id: "canonical-indexes",
    work: ({ db, pathname }) => {
      let drifted = false;
      const refused = refuses(() => {
        drifted =
          findCanonicalSqliteIndexDrift(
            resolveAurotroneStateCanonicalSchema(db),
            pathname,
            createSqliteTableContractReader(db),
          ).length > 0;
      });
      return refused || drifted;
    },
  },
  {
    id: "runtime-schema",
    work: ({ db, pathname }) => refuses(() => assertCurrentStateRuntimeSchema(db, pathname)),
  },
];

export type AurotroneStateSchemaRepairPlan = {
  decision: DoctorMaintenancePending;
  conditions: Readonly<Record<string, DoctorMaintenancePending>>;
};

export async function planAurotroneStateDatabaseDoctorRepair(
  options: Parameters<typeof planRepair>[0],
): Promise<AurotroneStateSchemaRepairPlan> {
  try {
    return await planRepair(options);
  } catch {
    return { decision: "undecidable", conditions: {} };
  }
}

async function planRepair(options: {
  env: NodeJS.ProcessEnv;
  integrityCheck?: "quick" | "full";
  now?: number;
}): Promise<AurotroneStateSchemaRepairPlan> {
  if (isStatePostgres()) {
    return { decision: "undecidable", conditions: {} };
  }
  const env = options.env;
  const pathname = resolveDatabasePath({ env });
  if (!existsSync(pathname)) {
    return { decision: "none", conditions: {} };
  }
  if (hasAurotroneStatePermissionDrift(pathname, env)) {
    return { decision: "work", conditions: { permissions: "work" } };
  }
  const conditions: Record<string, DoctorMaintenancePending> = { permissions: "none" };
  const decision = await decideDoctorPendingFromLiveStores(
    [pathname, resolveQuarantineStorePath(env), resolveClientCredentialStorePath(env)],
    () => {
      conditions["recorded-damage"] = hasRecordedStateDatabaseDamage(pathname, env)
        ? "work"
        : "none";
      using db = openNodeSqliteDatabase(pathname, { readOnly: true });
      if (hasDanglingSkillWorkshopCollectionReviewIndex(db)) {
        conditions["catalog-readability"] = "work";
        return "work";
      }
      conditions["catalog-readability"] = "none";
      const read: PlanRead = {
        db,
        pathname,
        env,
        integrityCheck: options.integrityCheck,
        now: options.now ?? Date.now(),
      };
      for (const condition of STATE_SCHEMA_REPAIR_CONDITIONS) {
        try {
          conditions[condition.id] = condition.work(read) ? "work" : "none";
        } catch {
          conditions[condition.id] = "undecidable";
        }
      }
      const answers = Object.values(conditions);
      return answers.includes("undecidable")
        ? "undecidable"
        : answers.includes("work")
          ? "work"
          : "none";
    },
  );
  return { decision, conditions };
}
