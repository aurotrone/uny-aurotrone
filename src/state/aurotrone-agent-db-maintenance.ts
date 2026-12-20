import type { DatabaseSync } from "node:sqlite";
import {
  clearNodeSqliteKyselyCacheForDatabase,
  enableNodeSqliteKyselyStatementCache,
} from "../infra/kysely-sync.js";
import { openNodeSqliteDatabase } from "../infra/node-sqlite.js";
import { repairDoctorSqliteIndexCorruptionAsync } from "../infra/sqlite-index-recovery.js";
import { runSqliteIntegrityOperationInWorker } from "../infra/sqlite-integrity-operation.js";
import { configureSqliteMaintenanceCache } from "../infra/sqlite-maintenance-cache.js";
import { invalidateSqliteSchemaFacts } from "../infra/sqlite-schema-facts.js";
import { SqliteSchemaMismatchError } from "../infra/sqlite-schema-issues.js";
import { createSubsystemLogger } from "../logging/subsystem.js";
import { normalizeAgentId } from "../routing/session-key.js";
import { getAgentDeletionDatabaseCleanup } from "./agent-deletion-cleanup.js";
import {
  AGENT_MEDIA_SCHEMA_VERSION,
  AUROTRONE_AGENT_SCHEMA_VERSION,
} from "./aurotrone-agent-db-contract.js";
import { invalidateAurotroneAgentDatabaseIntegrityBeforeMutation } from "./aurotrone-agent-db-lease.js";
import { assertAgentDatabaseMaintenanceAuthority } from "./aurotrone-agent-db-maintenance-authority.js";
import {
  assertExistingAgentSchemaOwner,
  assertAurotroneAgentSchemaContains,
  assertSupportedAgentSchemaVersion,
  readExistingAgentSchemaMeta,
} from "./aurotrone-agent-db-schema-helpers.js";
import { ensureAurotroneAgentDatabaseSchemaSteps } from "./aurotrone-agent-db-schema.js";
import { AGENT_FTS_SCHEMAS } from "./aurotrone-agent-fts-schema.js";
import { AUROTRONE_AGENT_SCHEMA_SQL } from "./aurotrone-agent-schema.js";
import { AUROTRONE_SQLITE_BUSY_TIMEOUT_MS } from "./aurotrone-state-db.js";
import type { AurotroneStateLeaseContext } from "./aurotrone-state-lease.js";
import { getAurotroneDatabaseMaintenanceScope } from "./aurotrone-state-maintenance-context.js";

const agentDbLog = createSubsystemLogger("state/agent-db");

export function assertAurotroneAgentDatabaseOwner(
  database: DatabaseSync,
  options: { agentId: string; pathname: string },
): NonNullable<ReturnType<typeof readExistingAgentSchemaMeta>> {
  invalidateSqliteSchemaFacts(database);
  const agentId = normalizeAgentId(options.agentId);
  const metadata = readExistingAgentSchemaMeta(database);
  if (!metadata) {
    throw new SqliteSchemaMismatchError(
      `Aurotrone agent database ${options.pathname} has no schema ownership metadata. Run aurotrone doctor --fix to inspect and repair its ownership.`,
    );
  }
  assertExistingAgentSchemaOwner(metadata, agentId, options.pathname);
  if (metadata.agentId !== agentId) {
    throw new SqliteSchemaMismatchError(
      `Aurotrone agent database ${options.pathname} belongs to agent ${metadata.agentId}; requested agent ${agentId}.`,
    );
  }
  return metadata;
}

export function assertAurotroneAgentDatabaseForMaintenance(
  database: DatabaseSync,
  options: { agentId: string; pathname: string; allowStartupIndexRepair?: boolean },
): boolean {
  const metadata = assertAurotroneAgentDatabaseOwner(database, options);

  const userVersion = assertSupportedAgentSchemaVersion(database, options.pathname);
  if (userVersion < AUROTRONE_AGENT_SCHEMA_VERSION) {
    throw new SqliteSchemaMismatchError(
      `Aurotrone agent database ${options.pathname} uses schema version ${userVersion}; run aurotrone doctor --fix before compacting it.`,
    );
  }
  if (metadata.schemaVersion !== userVersion) {
    throw new SqliteSchemaMismatchError(
      `Aurotrone agent database ${options.pathname} metadata schema version ${metadata.schemaVersion ?? "invalid"} does not match ${userVersion}; run aurotrone doctor --fix before compacting it.`,
    );
  }
  return assertAurotroneAgentSchemaContains(
    database,
    options.pathname,
    AUROTRONE_AGENT_SCHEMA_SQL,
    "current",
    options.allowStartupIndexRepair,
  );
}

export async function migrateAurotroneAgentDatabaseForMaintenance(
  options: {
    agentId: string;
    pathname: string;
    env?: NodeJS.ProcessEnv;
    register?: boolean;
    integrityCheck?: "quick" | "full";
  },
  maintenance: AurotroneStateLeaseContext,
): Promise<void> {
  const agentId = normalizeAgentId(options.agentId);
  const pathname = options.pathname;
  const env = { ...(options.env ?? process.env) };
  const cleanup = getAgentDeletionDatabaseCleanup({ agentId, path: pathname, env });
  const assertOwned = () => {
    maintenance.signal.throwIfAborted();
    assertAgentDatabaseMaintenanceAuthority(maintenance);
    cleanup?.assertCurrent();
  };
  assertOwned();
  invalidateAurotroneAgentDatabaseIntegrityBeforeMutation(pathname);
  const database = openNodeSqliteDatabase(pathname);
  try {
    invalidateSqliteSchemaFacts(database);
    configureSqliteMaintenanceCache(database);
    enableNodeSqliteKyselyStatementCache(database);
    database.exec(`PRAGMA busy_timeout = ${AUROTRONE_SQLITE_BUSY_TIMEOUT_MS};`);
    const metadata = readExistingAgentSchemaMeta(database);
    if (!metadata) {
      if (options.register) {
        assertAurotroneAgentDatabaseForMaintenance(database, { agentId, pathname });
      }
      return;
    }
    assertExistingAgentSchemaOwner(metadata, agentId, pathname);
    const userVersion = assertSupportedAgentSchemaVersion(database, pathname);
    const metadataVersion = metadata.schemaVersion;
    const hasCurrentVersion =
      userVersion >= AUROTRONE_AGENT_SCHEMA_VERSION && metadataVersion === userVersion;
    const hasSupportedOlderVersion =
      userVersion >= 1 &&
      userVersion < AUROTRONE_AGENT_SCHEMA_VERSION &&
      metadataVersion === userVersion;
    if (!hasCurrentVersion && !hasSupportedOlderVersion) {
      if (options.register) {
        assertAurotroneAgentDatabaseForMaintenance(database, { agentId, pathname });
      }
      return;
    }
    const repairIndexes = async () => {
      const changes = await repairDoctorSqliteIndexCorruptionAsync(database, pathname, {
        ftsSchemas: AGENT_FTS_SCHEMAS,
        label: `agent ${agentId}`,
        assertCurrent: () => {
          assertOwned();
          assertAurotroneAgentDatabaseOwner(database, { agentId, pathname });
          assertSupportedAgentSchemaVersion(database, pathname);
        },
      });
      for (const change of changes) {
        agentDbLog.warn(change);
      }
      return changes.length > 0;
    };
    if (userVersion === AGENT_MEDIA_SCHEMA_VERSION) {
      await repairIndexes();
    }
    const operation = ensureAurotroneAgentDatabaseSchemaSteps(database, {
      agentId,
      path: pathname,
      env,
      register: options.register,
      integrityCheck:
        options.integrityCheck ?? getAurotroneDatabaseMaintenanceScope()?.sqliteIntegrityCheck,
    });
    await runSqliteIntegrityOperationInWorker(operation, {
      busyTimeoutMs: AUROTRONE_SQLITE_BUSY_TIMEOUT_MS,
      signal: maintenance.signal,
      beforeResume: () => {
        assertOwned();
        invalidateSqliteSchemaFacts(database);
        assertExistingAgentSchemaOwner(readExistingAgentSchemaMeta(database), agentId, pathname);
        assertSupportedAgentSchemaVersion(database, pathname);
      },
      repairIntegrityError: repairIndexes,
    });
    assertOwned();
    assertAurotroneAgentDatabaseForMaintenance(database, {
      agentId,
      pathname,
    });
  } finally {
    clearNodeSqliteKyselyCacheForDatabase(database);
    database.close();
  }
}

export async function preparePendingAgentDeletionDatabasesForMaintenance(
  options: { targets: readonly { agentId: string; path: string }[]; env: NodeJS.ProcessEnv },
  maintenance: AurotroneStateLeaseContext,
): Promise<string[]> {
  const [{ withAgentDeletion }, { listPendingAgentDeletionJournalsAsync }] = await Promise.all([
    import("../agents/agent-lifecycle-registry.js"),
    import("./agent-deletion-journal.js"),
  ]);
  const { env } = options;
  const pending = await listPendingAgentDeletionJournalsAsync({ env });
  const pendingByAgent = new Map<string, string[]>();
  for (const target of options.targets) {
    const paths = pendingByAgent.get(target.agentId) ?? [];
    paths.push(target.path);
    pendingByAgent.set(target.agentId, paths);
  }
  const changes: string[] = [];
  for (const [agentId, paths] of pendingByAgent) {
    maintenance.assertOwned();
    const journal = pending.entries.find((entry) => entry.agentId === agentId);
    if (!journal) {
      throw new Error(`Agent ${agentId} deletion changed before schema preparation.`);
    }
    await withAgentDeletion(
      agentId,
      async (begin) => {
        const deletion = await begin(journal, { recoveryOperationId: journal.operationId });
        for (const pathname of paths) {
          await deletion.runDatabaseCleanup({ agentId, path: pathname }, () =>
            migrateAurotroneAgentDatabaseForMaintenance(
              { agentId, pathname, env, register: true },
              maintenance,
            ),
          );
          changes.push(
            `Prepared agent database schema in ${pathname} for pending deletion recovery.`,
          );
        }
      },
      { env },
    );
  }
  return changes;
}
