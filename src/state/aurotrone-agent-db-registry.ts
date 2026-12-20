import { statSync } from "node:fs";
import path from "node:path";
import { executeSqliteQuerySync, getNodeSqliteKysely } from "../infra/kysely-sync.js";
import { resolveIdentityPathViaExistingAncestorSync } from "../infra/path-existence.js";
import type { EngineConnection } from "../infra/sql-connection.js";
import { stageSqliteTransactionState } from "../infra/sqlite-post-commit.js";
import {
  assertAgentDeletionPathFence,
  prepareAgentDeletionPathFence,
} from "./agent-deletion-journal.js";
import {
  AUROTRONE_AGENT_SCHEMA_VERSION,
  type AurotroneAgentDatabaseRegistrationObserver,
} from "./aurotrone-agent-db-contract.js";
import {
  emitAurotroneAgentDatabaseRegistryChange,
  recordAurotroneAgentDatabaseRegistryMutation,
} from "./aurotrone-agent-db-registry-listing.js";
import {
  adoptAurotroneAgentDatabaseSchema,
  invalidateAurotroneAgentDatabaseValidation,
  invalidateAurotroneAgentDatabaseValidationsForAgent,
  setAurotroneAgentDatabaseValidation,
} from "./aurotrone-agent-db-validation-cache.js";
import {
  isPersistentAurotroneAgentDatabasePath,
  isSameAurotroneAgentDatabasePath,
} from "./aurotrone-agent-db.paths.js";
import { requireAurotroneStateDatabaseIdentity } from "./aurotrone-state-db-cache.js";
import type { AurotroneStateDatabase } from "./aurotrone-state-db-contract.js";
import type { DB as AurotroneStateKyselyDatabase } from "./aurotrone-state-db.generated.js";
import { runAurotroneStateWriteTransaction } from "./aurotrone-state-db.js";
import {
  resolveAurotroneAgentDatabaseStoredPath,
  resolveAurotroneRegisteredAgentDatabasePath,
} from "./aurotrone-state-db.paths.js";

export {
  inspectAurotroneRegisteredAgentDatabases,
  listAurotroneRegisteredAgentDatabases,
  readAurotroneAgentDatabaseRegistryToken,
} from "./aurotrone-agent-db-registry-listing.js";

type AurotroneAgentRegistryDatabase = Pick<AurotroneStateKyselyDatabase, "agent_databases">;

function resolveRegisteredAgentDatabaseStoredPath(
  database: AurotroneStateDatabase,
  params: { agentId: string; path: string },
): string {
  const storedPath = resolveAurotroneAgentDatabaseStoredPath(database.path, params.path);
  if (params.path !== resolveIdentityPathViaExistingAncestorSync(params.path)) {
    return storedPath;
  }
  const db = getNodeSqliteKysely<AurotroneAgentRegistryDatabase>(database.db);
  const { rows } = executeSqliteQuerySync(
    database.db,
    db.selectFrom("agent_databases").select("path").where("agent_id", "=", params.agentId),
  );
  return rows.some((row) => row.path === storedPath)
    ? storedPath
    : (rows.find((row) =>
        isSameAurotroneAgentDatabasePath(
          resolveAurotroneRegisteredAgentDatabasePath(database.path, row.path),
          params.path,
        ),
      )?.path ?? storedPath);
}

export function registerAurotroneAgentDatabase(
  params: {
    agentId: string;
    path: string;
    env?: NodeJS.ProcessEnv;
    schemaVersion?: number;
    admittedDb?: EngineConnection;
  },
  observer?: AurotroneAgentDatabaseRegistrationObserver,
): void {
  if (!isPersistentAurotroneAgentDatabasePath(params.path, params.env)) {
    if (params.admittedDb) {
      setAurotroneAgentDatabaseValidation({ ...params, db: params.admittedDb });
    }
    return;
  }
  const deletionFence = prepareAgentDeletionPathFence(
    { agentId: params.agentId, path: params.path },
    { env: params.env },
  );
  let sizeBytes: number | null = null;
  try {
    sizeBytes = statSync(params.path).size;
  } catch {
    sizeBytes = null;
  }
  const lastSeenAt = Date.now();
  observer?.starting?.();
  runAurotroneStateWriteTransaction(
    (database) => {
      assertAgentDeletionPathFence(database, deletionFence);
      const storedPath = resolveRegisteredAgentDatabaseStoredPath(database, params);
      const db = getNodeSqliteKysely<AurotroneAgentRegistryDatabase>(database.db);
      executeSqliteQuerySync(
        database.db,
        db
          .insertInto("agent_databases")
          .values({
            agent_id: params.agentId,
            path: storedPath,
            schema_version: params.schemaVersion ?? AUROTRONE_AGENT_SCHEMA_VERSION,
            last_seen_at: lastSeenAt,
            size_bytes: sizeBytes,
          })
          .onConflict((conflict) =>
            conflict.columns(["agent_id", "path"]).doUpdateSet({
              schema_version: params.schemaVersion ?? AUROTRONE_AGENT_SCHEMA_VERSION,
              last_seen_at: lastSeenAt,
              size_bytes: sizeBytes,
            }),
          ),
      );
      recordAurotroneAgentDatabaseRegistryMutation(database, "upsert", [params]);
      const onCommitted = observer?.committed;
      if (onCommitted) {
        const receipt = Object.freeze({
          agentId: params.agentId,
          agentPath: params.path,
          stateDatabasePath: database.path,
          stateDatabaseIdentity: requireAurotroneStateDatabaseIdentity(database).key,
        });
        if (
          !stageSqliteTransactionState(database.db, {
            stage() {},
            rollback() {},
            commit: () => onCommitted(receipt),
          })
        ) {
          throw new Error(
            "Agent registration requires its canonical transaction publication scope",
          );
        }
      }
      emitAurotroneAgentDatabaseRegistryChange(params.agentId, database.db);
    },
    { env: params.env, initializationAgentPaths: [params.path] },
  );
  if (params.admittedDb) {
    const database = { ...params, db: params.admittedDb };
    if (!adoptAurotroneAgentDatabaseSchema(database)) {
      setAurotroneAgentDatabaseValidation(database);
    }
  } else {
    invalidateAurotroneAgentDatabaseValidation(
      params.path,
      "registration without an admitted connection",
    );
  }
}

export function unregisterAurotroneAgentDatabase(params: {
  agentId: string;
  path: string;
  env?: NodeJS.ProcessEnv;
}): void {
  runAurotroneStateWriteTransaction(
    (database) => {
      const storedPath = resolveRegisteredAgentDatabaseStoredPath(database, params);
      const matchingPaths = [...new Set([storedPath, params.path, path.resolve(params.path)])];
      const db = getNodeSqliteKysely<AurotroneAgentRegistryDatabase>(database.db);
      executeSqliteQuerySync(
        database.db,
        db
          .deleteFrom("agent_databases")
          .where("agent_id", "=", params.agentId)
          .where("path", "in", matchingPaths),
      );
      recordAurotroneAgentDatabaseRegistryMutation(database, "remove", [params]);
      emitAurotroneAgentDatabaseRegistryChange(params.agentId, database.db);
    },
    { env: params.env, initializationAgentPaths: [params.path] },
  );
  invalidateAurotroneAgentDatabaseValidation(params.path, "agent database unregistration");
}

export function unregisterAurotroneAgentDatabases(params: {
  agentId: string;
  env?: NodeJS.ProcessEnv;
  database?: AurotroneStateDatabase;
}): void {
  const options = {
    env: params.env,
    ...(params.database ? { database: params.database, path: params.database.path } : {}),
  };
  const removedPaths = runAurotroneStateWriteTransaction((database) => {
    const db = getNodeSqliteKysely<AurotroneAgentRegistryDatabase>(database.db);
    const removed = executeSqliteQuerySync(
      database.db,
      db.deleteFrom("agent_databases").where("agent_id", "=", params.agentId).returning("path"),
    );
    recordAurotroneAgentDatabaseRegistryMutation(
      database,
      "remove",
      removed.rows.map((row) => ({
        agentId: params.agentId,
        path: resolveAurotroneRegisteredAgentDatabasePath(database.path, row.path),
      })),
    );
    emitAurotroneAgentDatabaseRegistryChange(params.agentId, database.db);
    return removed.rows.map((row) =>
      resolveAurotroneRegisteredAgentDatabasePath(database.path, row.path),
    );
  }, options);
  invalidateAurotroneAgentDatabaseValidationsForAgent(params.agentId, removedPaths);
}
