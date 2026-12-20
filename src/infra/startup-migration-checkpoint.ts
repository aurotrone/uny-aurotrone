import { randomUUID } from "node:crypto";
import { hostname } from "node:os";
import { getFileLockProcessStartTime } from "../shared/pid-alive.js";
import { withExistingAurotroneStateDatabaseCurrentReadOnly } from "../state/aurotrone-state-db-readonly.js";
import type { DB as AurotroneStateKyselyDatabase } from "../state/aurotrone-state-db.generated.js";
import { withAurotroneStateStartupMigrationCheckpointDatabase } from "../state/aurotrone-state-db.js";
import { resolveAurotroneStateSqlitePath } from "../state/aurotrone-state-db.paths.js";
import {
  acquireAurotroneStateLeaseInTransaction,
  readAurotroneStateLeaseExpiry,
  reclaimDeadAurotroneStateLeaseInTransaction,
  releaseAurotroneStateLeaseInTransaction,
  renewAurotroneStateLeaseInTransaction,
} from "../state/aurotrone-state-lease-store.js";
import { assertAurotroneStateWriteAllowed } from "../state/aurotrone-state-ownership.js";
import { VERSION } from "../version.js";
import { acquireWithWait } from "./acquire-with-wait.js";
import { withEngineStoreAdmission } from "./database-engine/admission-scope.js";
import { readGatewayLockProcessNamespace } from "./gateway-lock-payload.js";
import { executeSqliteQuerySync, getNodeSqliteKysely } from "./kysely-sync.js";
import type { EngineConnection } from "./sql-connection.js";
import { sqlitePrimaryResultCode } from "./sqlite-error-diagnostics.js";
import { runSqliteImmediateTransactionSync } from "./sqlite-transaction.js";
import {
  parseStateLeaseProcessOwner,
  type StateLeaseProcessOwner,
} from "./state-lease-process-owner.js";

type StartupMigrationCheckpointDatabase = Pick<
  AurotroneStateKyselyDatabase,
  "schema_meta" | "state_leases"
>;

const STARTUP_MIGRATION_META_KEY = "startup-migrations";
const STATE_MIGRATION_META_KEY = "state-migrations";
const STARTUP_MIGRATION_LEASE = {
  scope: "startup-migrations",
  key: "global",
};
const STARTUP_MIGRATION_LEASE_POLL_INTERVAL_MS = 250;
export const STARTUP_MIGRATION_LEASE_TTL_MS = 5 * 60_000;

export type StartupMigrationLease = {
  assertOwned: () => void;
  assertOwnedInTransaction: (database: EngineConnection, params?: { nowMs?: number }) => void;
  heartbeat: (params?: { nowMs?: number }) => void;
  release: () => void;
  readonly owner: string;
};

type StartupMigrationLeaseParams = {
  env?: NodeJS.ProcessEnv;
  owner?: string;
  ownerPid?: number;
};

type StartupMigrationLeaseWaitParams = StartupMigrationLeaseParams & {
  timeoutMs?: number;
  pollIntervalMs?: number;
  now?: () => number;
  monotonicNow?: () => number;
  sleep?: (ms: number) => Promise<void>;
};

class StartupMigrationLeaseConflictError extends Error {}
export class StartupMigrationLeaseLostError extends Error {}

function writeStartupMigrationCheckpointDatabase<T>(
  env: NodeJS.ProcessEnv,
  callback: (db: EngineConnection) => T,
): T {
  const databasePath = resolveAurotroneStateSqlitePath(env);
  return withAurotroneStateStartupMigrationCheckpointDatabase(
    (db) =>
      runSqliteImmediateTransactionSync(
        db,
        () => {
          assertAurotroneStateWriteAllowed({ database: db, databasePath, env });
          return callback(db);
        },
        {
          databaseLabel: databasePath,
          operationLabel: "state.startup-checkpoint.write",
        },
      ),
    { env, atomic: false },
  );
}

function assertStartupMigrationLeaseOwned(expiresAt: number | undefined): void {
  if (expiresAt === undefined) {
    throw new StartupMigrationLeaseLostError(
      "Aurotrone startup migration lease was lost before startup migrations completed; retry so migrations can run under a fresh lease.",
    );
  }
}

function acquireStartupMigrationLease(
  params: StartupMigrationLeaseParams,
  now: () => number,
): StartupMigrationLease {
  const env = params.env ?? process.env;
  const owner = params.owner ?? randomUUID();
  return withAurotroneStateStartupMigrationCheckpointDatabase(
    (connection) => {
      const nowMs = now();
      const ownerPid = params.ownerPid ?? process.pid;
      const leaseOwner: StateLeaseProcessOwner = {
        pid: ownerPid,
        host: hostname(),
        startedAt: getFileLockProcessStartTime(ownerPid),
        processNamespace: readGatewayLockProcessNamespace(),
      };
      const expiresAt = nowMs + STARTUP_MIGRATION_LEASE_TTL_MS;
      const identity = { ...STARTUP_MIGRATION_LEASE, owner };

      runSqliteImmediateTransactionSync(
        connection,
        () => {
          const db = connection;
          assertAurotroneStateWriteAllowed({
            database: db,
            databasePath: resolveAurotroneStateSqlitePath(env),
            env,
          });
          const acquire = () =>
            acquireAurotroneStateLeaseInTransaction(
              db,
              identity,
              STARTUP_MIGRATION_LEASE_TTL_MS,
              JSON.stringify({ version: VERSION, owner: leaseOwner }),
              nowMs,
            );
          if (acquire().kind === "held") {
            const existing = reclaimDeadAurotroneStateLeaseInTransaction(db, identity);
            if (existing) {
              const existingOwner = parseStateLeaseProcessOwner(existing.payloadJson);
              const ownerHint = existingOwner ? ` (held by pid ${existingOwner.pid})` : "";
              throw new StartupMigrationLeaseConflictError(
                `Aurotrone startup migrations are already running for this state directory; retry after the other Aurotrone process finishes or after ${new Date(existing.expiresAt ?? expiresAt).toISOString()}.${ownerHint}`,
              );
            }
            acquire();
          }
        },
        {
          databaseLabel: resolveAurotroneStateSqlitePath(env),
          operationLabel: "state.startup-migration.lease.acquire",
        },
      );

      return {
        owner,
        assertOwned: () =>
          assertStartupMigrationLeaseOwned(
            withEngineStoreAdmission(() =>
              withExistingAurotroneStateDatabaseCurrentReadOnly(
                ({ db }) => readAurotroneStateLeaseExpiry(db, identity),
                { env },
              ),
            ),
          ),
        assertOwnedInTransaction: (database, assertionParams = {}) => {
          assertStartupMigrationLeaseOwned(
            readAurotroneStateLeaseExpiry(database, identity, assertionParams.nowMs),
          );
        },
        heartbeat: (heartbeatParams = {}) => {
          const heartbeatNowMs = heartbeatParams.nowMs ?? Date.now();
          writeStartupMigrationCheckpointDatabase(env, (db) => {
            const renewed = renewAurotroneStateLeaseInTransaction(
              db,
              identity,
              STARTUP_MIGRATION_LEASE_TTL_MS,
              undefined,
              heartbeatNowMs,
            );
            assertStartupMigrationLeaseOwned(renewed);
          });
        },
        release: () => {
          writeStartupMigrationCheckpointDatabase(env, (db) =>
            releaseAurotroneStateLeaseInTransaction(db, identity),
          );
        },
      };
    },
    { env, atomic: true },
  );
}

export function acquireStartupMigrationLeaseWithWait(
  params: StartupMigrationLeaseWaitParams = {},
): Promise<StartupMigrationLease> {
  const now = params.now ?? Date.now;
  const monotonicNow = params.monotonicNow ?? performance.now.bind(performance);
  const timeoutMs = Math.max(
    0,
    Math.min(params.timeoutMs ?? STARTUP_MIGRATION_LEASE_TTL_MS, STARTUP_MIGRATION_LEASE_TTL_MS),
  );
  const pollIntervalMs = Math.max(
    1,
    params.pollIntervalMs ?? STARTUP_MIGRATION_LEASE_POLL_INTERVAL_MS,
  );
  const owner = params.owner ?? randomUUID();
  return acquireWithWait({
    deadlineMs: monotonicNow() + timeoutMs,
    pollIntervalMs,
    now: monotonicNow,
    sleep: params.sleep,
    acquire: () =>
      acquireStartupMigrationLease({ env: params.env, owner, ownerPid: params.ownerPid }, now),
    shouldRetry: (error) =>
      error instanceof StartupMigrationLeaseConflictError || sqlitePrimaryResultCode(error) === 5,
  });
}

export function invalidateSuccessfulMigrationCheckpointsInTransaction(
  database: EngineConnection,
): void {
  executeSqliteQuerySync(
    database,
    getNodeSqliteKysely<StartupMigrationCheckpointDatabase>(database)
      .deleteFrom("schema_meta")
      .where("meta_key", "in", [STATE_MIGRATION_META_KEY, STARTUP_MIGRATION_META_KEY]),
  );
}
