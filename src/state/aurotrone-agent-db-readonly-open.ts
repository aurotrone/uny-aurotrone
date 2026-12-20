import fs from "node:fs";
import type { DatabaseSync } from "node:sqlite";
import { isMainThread } from "node:worker_threads";
import { normalizeAgentId } from "@aurotrone/normalization-core/agent-id";
import { isDeletedAgentDatabasePath } from "../infra/agent-database-readers.js";
import { assertEngineStoreExecutionAllowed } from "../infra/database-engine/admission-scope.js";
import { observeConnection } from "../infra/database-engine/observation.js";
import { enableNodeSqliteKyselyStatementCache } from "../infra/kysely-sync-cache-state.js";
import { openNodeSqliteDatabase, resolveExistingSqliteFileUri } from "../infra/node-sqlite.js";
import type { EngineConnection } from "../infra/sql-connection.js";
import { sqlitePrimaryResultCode } from "../infra/sqlite-error-diagnostics.js";
import {
  admitSqliteSchema,
  getAdmittedSqliteSchemaFacts,
  runSqliteReadOperationSync,
} from "../infra/sqlite-schema-facts.js";
import { SqliteSchemaMismatchError } from "../infra/sqlite-schema-issues.js";
import { openSqliteReadOnlyDatabase } from "../infra/sqlite-snapshot-source.js";
import { runSqliteReadSnapshotSync } from "../infra/sqlite-transaction.js";
import { applySqlitePerformancePragmas } from "../infra/sqlite-wal.js";
import { resolveAgentCreationClaimAgentId } from "./agent-creation-claim.js";
import { prepareAgentDeletionJournalStatus } from "./agent-deletion-journal-status.js";
import { isArtifactPreservingStateRead } from "./artifact-preserving-state-reads.js";
import { loadAurotroneAgentCanonicalValidationReceipt } from "./aurotrone-agent-canonical-validation-receipt.js";
import { assertCanonicalSessionValidationSchema } from "./aurotrone-agent-canonical-validation-schema.js";
import { hasPendingAgentStartupColumns } from "./aurotrone-agent-db-additive-columns.js";
import type { AurotroneAgentDatabaseOptions } from "./aurotrone-agent-db-contract.js";
import { agentEngineInput, openAgentEngineStore } from "./aurotrone-agent-db-engine.js";
import { registerAurotroneAgentDatabaseIdentity } from "./aurotrone-agent-db-identity.js";
import {
  classifyAurotroneAgentDatabaseReadError,
  recordAurotroneAgentDatabaseReadOpenFailure,
} from "./aurotrone-agent-db-read-error.js";
import { registerAurotroneAgentDatabaseSyncResource } from "./aurotrone-agent-db-resources.js";
import {
  assertCanonicalAgentPersistenceVersion,
  assertExistingAgentSchemaOwner,
  assertSupportedAgentSchemaVersion,
  readExistingAgentSchemaMeta,
} from "./aurotrone-agent-db-schema-read.js";
import { revalidateAgentDatabaseTerminalOpen } from "./aurotrone-agent-db-terminal.js";
import {
  adoptAurotroneAgentDatabaseSchema,
  hasAurotroneAgentCanonicalValidation,
} from "./aurotrone-agent-db-validation-cache.js";
import {
  isIncognitoAurotroneAgentSqlitePath,
  resolveAurotroneAgentSqlitePath,
} from "./aurotrone-agent-db.paths.js";
import { readAurotroneDatabaseQuarantineFailure } from "./aurotrone-quarantine-store.js";
import { AUROTRONE_SQLITE_BUSY_TIMEOUT_MS } from "./aurotrone-state-db-contract.js";
import { resolveAurotroneStateSqlitePath } from "./aurotrone-state-db.paths.js";

export type AurotroneAgentReadOnlyDatabase = {
  agentId: string;
  db: EngineConnection;
  path: string;
};

export type AurotroneAgentReadOnlyDatabaseHandle = AurotroneAgentReadOnlyDatabase & {
  close: () => void;
};

export type AurotroneAgentDatabaseReadOnlyOpenResult =
  | { found: true; database: AurotroneAgentReadOnlyDatabaseHandle }
  | { found: false; reason: "database-missing" | "schema-missing" };

export type AurotroneAgentDatabaseReadOnlyResult<T> =
  | { found: true; value: T }
  | { found: false; reason: "database-missing" | "schema-missing" };

export function readAurotroneAgentDatabase<T>(
  database: AurotroneAgentReadOnlyDatabase,
  operation: (database: AurotroneAgentReadOnlyDatabase) => T,
): { found: true; value: T } | { found: false; reason: "schema-missing" } {
  try {
    return runSqliteReadOperationSync(database.db, () => {
      return hasAdmittedAgentReadOnlySchema(database)
        ? ({ found: true, value: operation(database) } as const)
        : ({ found: false, reason: "schema-missing" } as const);
    });
  } catch (error) {
    throw sqlitePrimaryResultCode(error) === 1
      ? classifyAurotroneAgentDatabaseReadError(database.db, error)
      : error;
  }
}

function hasAdmittedAgentReadOnlySchema(database: AurotroneAgentReadOnlyDatabase): boolean {
  const userVersion = assertSupportedAgentSchemaVersion(database.db, database.path);
  const schemaMeta = readExistingAgentSchemaMeta(database.db);
  assertCanonicalAgentPersistenceVersion(database.db, database.path, userVersion);
  if (!schemaMeta) {
    return false;
  }
  assertExistingAgentSchemaOwner(schemaMeta, database.agentId, database.path);
  assertCanonicalSessionValidationSchema(database.db);
  return true;
}

export function hasAurotroneAgentReadOnlySchema(
  database: AurotroneAgentReadOnlyDatabase,
  onAdmitted?: () => void,
): boolean {
  return runSqliteReadOperationSync(database.db, () => {
    if (!hasAdmittedAgentReadOnlySchema(database)) {
      return false;
    }
    onAdmitted?.();
    return true;
  });
}

export function readAurotroneAgentDatabaseSnapshot<T>(
  database: AurotroneAgentReadOnlyDatabase,
  operation: (database: AurotroneAgentReadOnlyDatabase) => T,
): AurotroneAgentDatabaseReadOnlyResult<T> {
  let result!: AurotroneAgentDatabaseReadOnlyResult<T>;
  runSqliteReadSnapshotSync(database.db, () => {
    result = readAurotroneAgentDatabase(database, operation);
    return result.found ? result.value : undefined;
  });
  return result;
}

export function withFreshAurotroneAgentDatabaseReadOnly<T>(
  operation: (database: AurotroneAgentReadOnlyDatabase) => T,
  options: AurotroneAgentDatabaseOptions,
  behavior: { allowExtension?: boolean; snapshot?: boolean } = {},
): AurotroneAgentDatabaseReadOnlyResult<T> {
  const opened = openAurotroneAgentDatabaseReadOnly(options, behavior);
  if (!opened.found) {
    return opened;
  }
  try {
    return behavior.snapshot
      ? readAurotroneAgentDatabaseSnapshot(opened.database, operation)
      : readAurotroneAgentDatabase(opened.database, operation);
  } finally {
    opened.database.close();
  }
}

export function openAurotroneAgentDatabaseReadOnly(
  options: AurotroneAgentDatabaseOptions,
  behavior: { allowExtension?: boolean; lifecycle?: "agent" } = {},
): AurotroneAgentDatabaseReadOnlyOpenResult {
  const engineInput = agentEngineInput();
  if (engineInput) {
    assertEngineStoreExecutionAllowed();
  }
  const agentId = normalizeAgentId(options.agentId);
  const pathname = resolveAurotroneAgentSqlitePath({ ...options, agentId });
  if (isIncognitoAurotroneAgentSqlitePath(pathname, { agentId, env: options.env })) {
    return { found: false, reason: "database-missing" };
  }
  if (isDeletedAgentDatabasePath(pathname)) {
    const statePath = resolveAurotroneStateSqlitePath(options.env ?? process.env);
    const creationAgentId = resolveAgentCreationClaimAgentId(agentId, statePath);
    if (
      !creationAgentId ||
      !isDeletedAgentDatabasePath(pathname, creationAgentId) ||
      prepareAgentDeletionJournalStatus(statePath, agentId)() !== "complete"
    ) {
      return { found: false, reason: "database-missing" };
    }
  }
  if (!fs.existsSync(pathname)) {
    return { found: false, reason: "database-missing" };
  }
  revalidateAgentDatabaseTerminalOpen(pathname);
  const persistedQuarantine = readAurotroneDatabaseQuarantineFailure("agent", pathname, {
    env: options.env,
  });
  if (persistedQuarantine) {
    recordAurotroneAgentDatabaseReadOpenFailure(persistedQuarantine);
    throw persistedQuarantine;
  }
  let db: DatabaseSync;
  try {
    db = engineInput
      ? openNodeSqliteDatabase(resolveExistingSqliteFileUri(pathname), {
          timeout: AUROTRONE_SQLITE_BUSY_TIMEOUT_MS,
        })
      : openSqliteReadOnlyDatabase(pathname, {
          timeout: AUROTRONE_SQLITE_BUSY_TIMEOUT_MS,
          ...(behavior.allowExtension ? { allowExtension: true } : {}),
        });
  } catch (error) {
    recordAurotroneAgentDatabaseReadOpenFailure(error);
    throw error;
  }
  let closed = false;
  let selected: EngineConnection = db;
  let unregister: (() => void) | undefined;
  const close = () => {
    if (closed) {
      return;
    }
    if (selected !== db && selected.isOpen) {
      selected.close();
    }
    if (db.isOpen) {
      db.close();
    }
    closed = true;
    unregister?.();
    unregister = undefined;
  };
  try {
    let database: AurotroneAgentReadOnlyDatabaseHandle;
    if (engineInput) {
      selected = openAgentEngineStore(
        db,
        agentId,
        pathname,
        true,
        (connection, error) => {
          selected = connection;
          throw error;
        },
        true,
      );
      registerAurotroneAgentDatabaseIdentity(selected);
      database = { agentId, db: selected, path: pathname, close };
    } else {
      observeConnection(db);
      enableNodeSqliteKyselyStatementCache(db);
      applySqlitePerformancePragmas(db, { databasePath: pathname });
      registerAurotroneAgentDatabaseIdentity(db);
      const privatePath = isArtifactPreservingStateRead("agent", pathname)
        ? db.location()
        : undefined;
      database = { agentId, db, path: privatePath ?? pathname, close };
      const hasSchema =
        adoptAurotroneAgentDatabaseSchema(database) ||
        runSqliteReadOperationSync(db, () => {
          admitSqliteSchema(db);
          if (!hasAdmittedAgentReadOnlySchema(database)) {
            return false;
          }
          const schema = getAdmittedSqliteSchemaFacts(database.db);
          if (schema && hasPendingAgentStartupColumns(schema.tableSql)) {
            throw new SqliteSchemaMismatchError(
              `Aurotrone agent database ${database.path} requires writable startup admission before session reads; restart the Gateway or run aurotrone doctor --fix.`,
            );
          }
          return true;
        });
      if (!hasSchema) {
        close();
        return { found: false, reason: "schema-missing" };
      }
      if (!isMainThread) {
        loadAurotroneAgentCanonicalValidationReceipt(database);
        hasAurotroneAgentCanonicalValidation(database);
      }
    }
    if (behavior.lifecycle === "agent") {
      unregister = registerAurotroneAgentDatabaseSyncResource({
        agentId,
        path: pathname,
        revoke: close,
        close,
      });
    }
    return { found: true, database };
  } catch (error) {
    close();
    recordAurotroneAgentDatabaseReadOpenFailure(error);
    throw error;
  }
}
