import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { isMainThread } from "node:worker_threads";
import { openNodeSqliteDatabase, resolveExistingSqliteFileUri } from "../infra/node-sqlite.js";
import type { EngineConnection } from "../infra/sql-connection.js";
import { setSqliteBusyTimeout } from "../infra/sqlite-busy-timeout.js";
import { getOrLoadSqliteDatabaseAdmissionForPath } from "../infra/sqlite-database-admission.js";
import { resolveSqliteInspectionSignal } from "../infra/sqlite-readonly-worker-context.js";
import {
  invalidateSqliteSchemaFacts,
  runSqliteReadOperationSync,
} from "../infra/sqlite-schema-facts.js";
import { openSqliteReadOnlyDatabase } from "../infra/sqlite-snapshot-source.js";
import { normalizeAgentId } from "../routing/session-key.js";
import { agentDatabaseBorrowers as cache } from "./aurotrone-agent-db-borrower.js";
import {
  AUROTRONE_AGENT_SCHEMA_VERSION,
  type AurotroneAgentDatabaseOwnerInspection,
} from "./aurotrone-agent-db-contract.js";
import { agentEngineInput, openAgentEngineStore } from "./aurotrone-agent-db-engine.js";
import { agentSchemaMetadataKey } from "./aurotrone-agent-db-metadata.js";
import {
  assertSupportedAgentSchemaVersion,
  readExistingAgentSchemaMeta,
} from "./aurotrone-agent-db-schema-read.js";
import { AUROTRONE_SQLITE_BUSY_TIMEOUT_MS } from "./aurotrone-state-db-contract.js";
import { tableExists } from "./aurotrone-state-db-schema-helpers.js";

export async function inspectFreshAgentDatabaseOwner(
  pathname: string,
): Promise<AurotroneAgentDatabaseOwnerInspection> {
  if (!agentEngineInput()) {
    return inspectAurotroneAgentDatabaseOwner(pathname, { revalidateSchema: true });
  }
  const { createAgentSchemaInspectionWorker } =
    await import("./aurotrone-agent-schema-inspection-worker.js");
  await using reader = createAgentSchemaInspectionWorker();
  try {
    const inspection = await reader.inspect({
      pathname,
      supportedVersion: AUROTRONE_AGENT_SCHEMA_VERSION,
      inspectOwnership: true,
    });
    const meta = inspection?.agentSchemaMeta;
    if (
      !inspection ||
      inspection.failure ||
      inspection.reason !== undefined ||
      inspection.version < AUROTRONE_AGENT_SCHEMA_VERSION ||
      (inspection.minReader ?? inspection.version) > AUROTRONE_AGENT_SCHEMA_VERSION ||
      meta?.role !== "agent" ||
      !meta.agentId ||
      meta.schemaVersion !== inspection.version
    ) {
      return { status: "unreadable" };
    }
    return { status: "owned", agentId: normalizeAgentId(meta.agentId) };
  } catch {
    resolveSqliteInspectionSignal()?.throwIfAborted();
    return { status: "unreadable" };
  }
}

export function inspectAurotroneAgentDatabaseOwner(
  pathname: string,
  options?: { revalidateSchema: true },
): AurotroneAgentDatabaseOwnerInspection {
  if (isMainThread && agentEngineInput()) {
    const metadata = getOrLoadSqliteDatabaseAdmissionForPath(
      pathname,
      agentSchemaMetadataKey,
      () => undefined,
    );
    if (!options?.revalidateSchema && metadata?.role === "agent" && metadata.agentId) {
      return { status: "owned", agentId: normalizeAgentId(metadata.agentId) };
    }
    throw new Error(
      "PostgreSQL agent ownership requires worker preparation before synchronous inspection; use the asynchronous agent database preparation owner.",
    );
  }
  let db: DatabaseSync | undefined;
  let engine: EngineConnection | undefined;
  try {
    const resolvedPath = path.resolve(pathname);
    const opened = cache.databases.get(resolvedPath);
    if (!options?.revalidateSchema && opened?.db.isOpen && !cache.failures.has(resolvedPath)) {
      runSqliteReadOperationSync(opened.db, () =>
        assertSupportedAgentSchemaVersion(opened.db, pathname),
      );
      cache.idleTimers.get(opened.db)?.refresh();
      return { status: "owned", agentId: opened.agentId };
    }
    db = agentEngineInput()
      ? openNodeSqliteDatabase(resolveExistingSqliteFileUri(pathname), {
          timeout: AUROTRONE_SQLITE_BUSY_TIMEOUT_MS,
        })
      : openSqliteReadOnlyDatabase(pathname, { readOnly: true });
    setSqliteBusyTimeout(db, AUROTRONE_SQLITE_BUSY_TIMEOUT_MS);
    if (agentEngineInput()) {
      engine = openAgentEngineStore(db, undefined, pathname, true);
    } else if (options?.revalidateSchema) {
      invalidateSqliteSchemaFacts(db);
      if (tableExists(db, "aurotrone_engine_anchor")) {
        return { status: "unreadable" };
      }
    }
    assertSupportedAgentSchemaVersion(engine ?? db, pathname);
    const existing = readExistingAgentSchemaMeta(engine ?? db);
    if (!existing) {
      return { status: "unowned" };
    }
    if (existing.role !== "agent" || !existing.agentId) {
      return { status: "unreadable" };
    }
    return { status: "owned", agentId: normalizeAgentId(existing.agentId) };
  } catch {
    return { status: "unreadable" };
  } finally {
    try {
      engine?.close();
    } finally {
      db?.close();
    }
  }
}
