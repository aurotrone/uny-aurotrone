import fs from "node:fs";
import path from "node:path";
import { withEngineStoreAdmission } from "../infra/database-engine/admission-scope.js";
import { hasErrnoCode } from "../infra/errno.js";
import type { EngineConnection } from "../infra/sql-connection.js";
import { isPostgresSqlConnection } from "../infra/sql-connection.js";
import { runWithSqliteBusyTimeout } from "../infra/sqlite-busy-timeout.js";
import { resolveSqliteInspectionSignal } from "../infra/sqlite-readonly-worker-context.js";
import { prepareSqliteReadOnlyLocation } from "../infra/sqlite-snapshot-source.js";
import { isLiveStateRead } from "./artifact-preserving-state-reads.js";
import { createAgentDatabaseLeaseStaleReasonReader } from "./aurotrone-agent-db-lease-provenance.js";
import { readAgentDatabaseLeases } from "./aurotrone-agent-db-lease-rows.js";
import { AurotroneAgentDatabaseLeaseActiveError } from "./aurotrone-agent-db-lease.js";
import { openAuroStateDatabaseCache } from "./aurotrone-state-db-cache.js";
import type {
  AurotroneStateDatabaseOptions,
  AurotroneStateSchemaReadAdmission,
} from "./aurotrone-state-db-contract.js";
import { isStatePostgres } from "./aurotrone-state-db-engine.js";
import { withAurotroneStateReadOnlyLocation } from "./aurotrone-state-db-read-connection.js";
import { tableExists } from "./aurotrone-state-db-schema-helpers.js";
import { resolveAurotroneStateSqlitePath } from "./aurotrone-state-db.paths.js";

export async function readActiveAurotroneAgentDatabaseLeasesReadOnly(
  options: AurotroneStateDatabaseOptions = {},
  admitSchema?: AurotroneStateSchemaReadAdmission,
  signal = resolveSqliteInspectionSignal(),
): Promise<ReturnType<typeof readAgentDatabaseLeases>> {
  signal?.throwIfAborted();
  const pathname = path.resolve(options.path ?? resolveAurotroneStateSqlitePath(options.env));
  try {
    await fs.promises.stat(pathname);
  } catch (error) {
    if (hasErrnoCode(error, "ENOENT")) {
      return [];
    }
    throw error;
  }
  const cached = openAuroStateDatabaseCache.isAurotroneStateDatabaseOpen(pathname)
    ? openAuroStateDatabaseCache.getAurotroneStateDatabaseIfOpenAtPath(pathname)
    : undefined;
  if (!cached) {
    const prepared =
      isStatePostgres() || isLiveStateRead()
        ? undefined
        : await prepareSqliteReadOnlyLocation(pathname, {
            signal,
            preserveSourceArtifacts: true,
            requireCleanup: true,
            reuse: true,
          });
    try {
      signal?.throwIfAborted();
      return withEngineStoreAdmission(() =>
        withAurotroneStateReadOnlyLocation(
          ({ db }) => readActiveAurotroneAgentDatabaseLeasesInDatabase(db),
          pathname,
          prepared?.location ?? pathname,
          admitSchema,
          undefined,
          prepared?.cleanupRoot,
        ),
      );
    } finally {
      await prepared?.cleanupAsync();
    }
  }
  signal?.throwIfAborted();
  return withEngineStoreAdmission(() => {
    const closeAdmission = isPostgresSqlConnection(cached.db)
      ? undefined
      : admitSchema?.(cached.db);
    try {
      return readActiveAurotroneAgentDatabaseLeasesInDatabase(cached.db);
    } finally {
      closeAdmission?.();
    }
  });
}

function readActiveAurotroneAgentDatabaseLeasesInDatabase(database: EngineConnection) {
  const read = () => {
    if (!tableExists(database, "agent_database_leases")) {
      return [];
    }
    const staleReasonFor = createAgentDatabaseLeaseStaleReasonReader();
    return readAgentDatabaseLeases(database).filter((row) => !staleReasonFor(row));
  };
  return isPostgresSqlConnection(database) ? read() : runWithSqliteBusyTimeout(database, 250, read);
}

export async function assertNoAurotroneAgentDatabaseLeasesReadOnly(
  options: AurotroneStateDatabaseOptions = {},
  admitSchema?: AurotroneStateSchemaReadAdmission,
  signal?: AbortSignal,
): Promise<void> {
  const owners = await readActiveAurotroneAgentDatabaseLeasesReadOnly(options, admitSchema, signal);
  const [owner] = owners;
  if (owner) {
    throw new AurotroneAgentDatabaseLeaseActiveError(
      `Agent ${owner.agent_id} database is still open in process ${owner.owner_pid}; stop the Gateway and other Aurotrone processes, or reboot, then rerun aurotrone doctor --fix.`,
      [...new Set(owners.map((row) => row.owner_pid))],
    );
  }
}
