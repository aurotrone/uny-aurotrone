import { statSync } from "node:fs";
import {
  assertNodeSqliteDisposalAllowed,
  disposeNodeSqliteDependents,
} from "../infra/kysely-sync-cache-state.js";
import { isPostgresSqlConnection, sqlPublicationAnchor } from "../infra/sql-connection.js";
import { setSqliteBusyTimeout } from "../infra/sqlite-busy-timeout.js";
import { revokeSqliteDatabaseAdmissionsForPath } from "../infra/sqlite-database-admission.js";
import { releaseAgentCreationClaimHandle } from "./agent-creation-claim.js";
import { releaseAgentDeletionDatabaseCleanup } from "./agent-deletion-cleanup.js";
import type { AurotroneAgentDatabase } from "./aurotrone-agent-db-contract.js";
import {
  isAurotroneAgentDatabasePathCurrent,
  readAurotroneAgentDatabaseIdentity,
} from "./aurotrone-agent-db-identity.js";
import { releaseAurotroneAgentDatabaseLease } from "./aurotrone-agent-db-lease.js";
import { invalidateAurotroneAgentDatabaseValidation } from "./aurotrone-agent-db-validation-cache.js";

export async function stopAgentDatabaseWalMaintenance(
  database: AurotroneAgentDatabase,
): Promise<void> {
  const startedAt = performance.now();
  await database.walMaintenance.stop();
  database.closeTiming = { startedAt, walStopMs: performance.now() - startedAt };
}

export function createAgentDatabaseHandleCloser(cache: {
  leases: Map<string, { leaseId: string; env: NodeJS.ProcessEnv }>;
  failures: ReadonlyMap<string, unknown>;
  idleTimers: WeakMap<AurotroneAgentDatabase["db"], Disposable>;
}) {
  return function closeCachedAurotroneAgentDatabase(database: AurotroneAgentDatabase) {
    const timing = database.closeTiming ?? { startedAt: performance.now() };
    delete database.closeTiming;
    const lease = cache.leases.get(database.path);
    const alreadyClosed = !database.db.isOpen;
    const priorCheckpointError = database.walMaintenance.health?.state === "error";
    const postgres = isPostgresSqlConnection(database.db);
    const anchor = sqlPublicationAnchor(database.db);
    assertNodeSqliteDisposalAllowed(anchor);
    let clean: { path: string } | undefined;
    let retainRuntimeProof: boolean;
    try {
      if (!alreadyClosed && !postgres) {
        setSqliteBusyTimeout(anchor, 0);
      }
      disposeNodeSqliteDependents(anchor);
      const checkpointAt = performance.now();
      database.walMaintenance.close({ checkpointMode: "TRUNCATE" });
      timing.checkpointMs = performance.now() - checkpointAt;
      const healthy =
        !cache.failures.has(database.path) &&
        !priorCheckpointError &&
        database.walMaintenance.health?.state !== "error";
      const pathCurrent = !alreadyClosed && healthy && isAurotroneAgentDatabasePathCurrent(database);
      timing.checkpoint = {
        alreadyClosed,
        pathCurrent,
        state: database.walMaintenance.health?.state,
        logFrames: database.walMaintenance.health?.logFrames,
        checkpointedFrames: database.walMaintenance.health?.checkpointedFrames,
      };
      retainRuntimeProof = healthy && (alreadyClosed || pathCurrent);
      const nativeCloseAt = performance.now();
      if (database.db.isOpen) {
        database.db.close();
      }
      if (postgres && anchor.isOpen) {
        anchor.close();
      }
      timing.nativeCloseMs = performance.now() - nativeCloseAt;
      if (pathCurrent && !postgres) {
        const { canonicalPath } = readAurotroneAgentDatabaseIdentity(database);
        const walBytes = statSync(`${canonicalPath}-wal`, { throwIfNoEntry: false })?.size ?? 0;
        timing.checkpoint.walBytes = walBytes;
        if (walBytes === 0) {
          clean = { path: database.path };
        }
      }
    } catch (error) {
      if (lease) {
        invalidateAurotroneAgentDatabaseValidation(database.path, "a failed close");
        revokeSqliteDatabaseAdmissionsForPath(database.path);
      }
      throw error;
    }
    let incomplete = false;
    if (lease) {
      const receipt = releaseAurotroneAgentDatabaseLease(
        lease.leaseId,
        { env: lease.env, initializationAgentPaths: [database.path] },
        clean ??
          (retainRuntimeProof ? (postgres ? "postgres-closed" : "uncheckpointed") : undefined),
        timing,
      );
      incomplete =
        receipt === "checkpoint-incomplete" &&
        timing.checkpoint.pathCurrent &&
        timing.checkpoint.state === "blocked" &&
        (timing.checkpoint.walBytes ?? 0) > 0;
      cache.leases.delete(database.path);
    }
    releaseAgentDeletionDatabaseCleanup(database);
    releaseAgentCreationClaimHandle(database);
    cache.idleTimers.get(database.db)?.[Symbol.dispose]();
    cache.idleTimers.delete(database.db);
    return incomplete ? "checkpoint-incomplete" : "closed";
  };
}
