import { existsSync } from "node:fs";
import path from "node:path";
import { getDatabaseEngineInput } from "../infra/database-engine/context.js";
import { withPersistedStateOwnerInspection } from "../infra/gateway-state-owner-record.js";
import {
  assertStateDatabaseAccessAllowed,
  getStateDatabaseSchemaLease,
} from "../infra/gateway-state-owner.js";
import {
  hasOrphanedSqliteSidecars,
  quarantineOrphanedSqliteSidecars,
} from "../infra/sqlite-files.js";
import { deferSqliteSnapshotCleanupAfterRead } from "../infra/sqlite-readonly-location-cleanup.js";
import { prepareSqliteReadOnlyLocation } from "../infra/sqlite-snapshot-source.js";
import { withStateDatabaseSchemaMaintenance } from "../infra/state-database-maintenance.js";
import { isLiveStateRead } from "./artifact-preserving-state-reads.js";
import { getAurotroneDatabaseMaintenanceScope } from "./aurotrone-state-db-async-lifecycle.js";
import type { AurotroneStateSchemaReadAdmission } from "./aurotrone-state-db-contract.js";
import { executeExistingAurotroneStateRead } from "./aurotrone-state-db-readonly.js";
import { inspectAurotroneStateOwnershipWithWorker } from "./aurotrone-state-ownership-worker.js";
import {
  assertOwnershipAllowsWrite,
  inspectOwnershipThroughConnection,
  parseExternalOwnership,
} from "./aurotrone-state-ownership.js";

type StateWriteAdmissionOptions = {
  databasePath: string;
  env?: NodeJS.ProcessEnv;
  recoverOrphanedSidecars?: boolean;
  signal?: AbortSignal;
  openStateSchemaReadAdmission?: AurotroneStateSchemaReadAdmission;
};

export function assertAurotroneStateWriteAllowedAtPath(
  options: StateWriteAdmissionOptions,
): Promise<void> {
  return withPersistedStateOwnerInspection(() => assertWriteAllowed(options));
}

async function assertWriteAllowed(options: StateWriteAdmissionOptions): Promise<void> {
  options.signal?.throwIfAborted();
  const databasePath = path.resolve(options.databasePath);
  assertStateDatabaseAccessAllowed(databasePath);
  const recoverOrphanedSidecars = options.recoverOrphanedSidecars !== false;
  if (recoverOrphanedSidecars && hasOrphanedSqliteSidecars(databasePath)) {
    withStateDatabaseSchemaMaintenance({ databasePath }, () =>
      quarantineOrphanedSqliteSidecars(databasePath),
    );
  }
  if (!existsSync(databasePath)) {
    return;
  }
  const env = options.env ?? process.env;
  if (getDatabaseEngineInput("state")) {
    const read = await executeExistingAurotroneStateRead(
      { path: databasePath, env },
      { type: "stateBootstrap.ownership", input: { pathname: databasePath } },
      { current: true, signal: options.signal },
    );
    options.signal?.throwIfAborted();
    assertStateDatabaseAccessAllowed(databasePath);
    assertOwnershipAllowsWrite(read?.ownership ?? null, databasePath, env);
    return;
  }
  if (
    !isLiveStateRead() &&
    !options.openStateSchemaReadAdmission &&
    !getAurotroneDatabaseMaintenanceScope() &&
    !getStateDatabaseSchemaLease(databasePath)
  ) {
    const ownershipJson = await inspectAurotroneStateOwnershipWithWorker(
      databasePath,
      options.signal,
    );
    options.signal?.throwIfAborted();
    assertStateDatabaseAccessAllowed(databasePath);
    assertOwnershipAllowsWrite(
      ownershipJson === "null" ? null : parseExternalOwnership(ownershipJson, databasePath),
      databasePath,
      env,
    );
    return;
  }
  const prepared = isLiveStateRead()
    ? undefined
    : await prepareSqliteReadOnlyLocation(databasePath, {
        preserveSourceArtifacts: true,
        signal: options.signal,
        reuse: true,
      });
  let readSucceeded = false;
  try {
    options.signal?.throwIfAborted();
    assertStateDatabaseAccessAllowed(databasePath);
    assertOwnershipAllowsWrite(
      inspectOwnershipThroughConnection(
        prepared?.location ?? databasePath,
        databasePath,
        options.openStateSchemaReadAdmission,
      ),
      databasePath,
      env,
    );
    readSucceeded = true;
  } finally {
    await prepared?.cleanupAsync().catch((error: unknown) => {
      if (!readSucceeded || !deferSqliteSnapshotCleanupAfterRead(error, prepared.cleanupRoot)) {
        throw error;
      }
    });
  }
}
