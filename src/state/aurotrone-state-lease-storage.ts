import { setTimeout as sleep } from "node:timers/promises";
import { computeBackoff } from "../infra/backoff.js";
import { withEngineStoreAdmission } from "../infra/database-engine/admission-scope.js";
import { isStateDatabaseMaintenanceContention } from "../infra/gateway-state-owner-record.js";
import { captureStateDatabaseAccess } from "../infra/gateway-state-owner.js";
import { isPostgresSqlConnection, type EngineConnection } from "../infra/sql-connection.js";
import { prepareSqliteDatabaseScopedWriteRevisionForPath } from "../infra/sqlite-database-admission.js";
import { isSqliteLockError } from "../infra/sqlite-error-diagnostics.js";
import { extractSqliteTableSchema } from "../infra/sqlite-schema-sql.js";
import type { SqliteTransactionOptions } from "../infra/sqlite-transaction.js";
import type { DatabasePathIdentity } from "../infra/sqlite-worker-identity.js";
import { retainAurotroneStateDatabaseForIdle } from "./aurotrone-state-db-cache.js";
import {
  AUROTRONE_SQLITE_BUSY_TIMEOUT_MS,
  type AurotroneStateDatabase,
} from "./aurotrone-state-db-contract.js";
import { isStatePostgres } from "./aurotrone-state-db-engine.js";
import { runExistingAurotroneStateWriteTransaction } from "./aurotrone-state-db-existing-write.js";
import { withAurotroneStateDatabaseReadOnly } from "./aurotrone-state-db-readonly.js";
import {
  openAurotroneStateDatabase,
  runAurotroneStateWriteTransaction,
  runWithAurotroneStateBusyTimeout,
  type AurotroneStateDatabaseOptions,
} from "./aurotrone-state-db.js";
import { resolveDatabasePath } from "./aurotrone-state-db.paths.js";
import {
  createAurotroneStateLeaseLostError,
  toAurotroneStateLeaseVerificationError,
} from "./aurotrone-state-lease-error.js";
import {
  LEASE_CONTENTION_RETRY_MS,
  LEASE_CONTENTION_RETRY_TIMEOUT_MS,
} from "./aurotrone-state-lease-heartbeat-shared.js";
import {
  readAurotroneStateLeaseExpiry,
  readAurotroneStateLeaseLoss,
  releaseAurotroneStateLeaseInTransaction,
  renewAurotroneStateLeaseInTransaction,
  stateLeaseWriteScope,
} from "./aurotrone-state-lease-store.js";
import type { AurotroneStateLeaseIdentity } from "./aurotrone-state-lease.types.js";
import { getAurotroneDatabaseMaintenanceScope } from "./aurotrone-state-maintenance-context.js";
import { AUROTRONE_STATE_SCHEMA_SQL } from "./aurotrone-state-schema.js";
import type { AurotroneStateWorkerContext } from "./aurotrone-state-worker-context.types.js";

export type AurotroneStateLeaseNativeSource = {
  context: AurotroneStateWorkerContext;
  identity: DatabasePathIdentity;
  database?: AurotroneStateDatabase;
};

export type AurotroneStateLeaseDatabase = {
  scope: "shared";
  options?: AurotroneStateDatabaseOptions;
  schemaPolicy?: "existing";
};
const leaseSchema = ["schema_meta", "state_leases"]
  .map((table) =>
    extractSqliteTableSchema(AUROTRONE_STATE_SCHEMA_SQL, table, {
      endMarker: ") STRICT;",
      errorMessage: "Existing lease schema is unavailable.",
    }),
  )
  .join("\n");

export function prepareLeaseDatabase(database: AurotroneStateLeaseDatabase): void {
  if (database.schemaPolicy !== "existing") {
    runWithAurotroneStateBusyTimeout(() => undefined, database.options ?? {}, 0);
  }
}

export function resolveLeaseDatabasePath(database: AurotroneStateLeaseDatabase): string {
  return database.schemaPolicy === "existing"
    ? resolveDatabasePath(database.options)
    : openAurotroneStateDatabase(database.options).path;
}
function readLeaseDatabase<T>(
  database: AurotroneStateLeaseDatabase,
  operation: (db: EngineConnection) => T,
): T {
  return database.schemaPolicy === "existing"
    ? withAurotroneStateDatabaseReadOnly(({ db }) => operation(db), database.options)
    : operation(openAurotroneStateDatabase(database.options).db);
}

export function withLeaseWriteTransaction<T>(
  database: AurotroneStateLeaseDatabase,
  operationLabel: string,
  operation: (db: EngineConnection) => T,
  busyTimeoutMs = 0,
  singleStatement?: true,
): T {
  const transactionOptions = {
    operationLabel,
    busyTimeoutMs,
    beginLockFailureReporting: busyTimeoutMs === 0 ? "suppress" : undefined,
  } satisfies SqliteTransactionOptions;
  if (database.schemaPolicy === "existing") {
    return runExistingAurotroneStateWriteTransaction(
      ({ db }) => operation(db),
      database.options ?? {},
      { ...transactionOptions, schemaSql: leaseSchema },
    );
  }
  return withEngineStoreAdmission(() => {
    const stateDatabase = database.options?.database ?? openAurotroneStateDatabase(database.options);
    return runAurotroneStateWriteTransaction(
      ({ db }) => operation(db),
      { ...database.options, database: stateDatabase },
      {
        ...transactionOptions,
        singleStatement:
          singleStatement && !isPostgresSqlConnection(stateDatabase.db) ? true : undefined,
      },
    );
  });
}

export const STATE_LEASE_WRITE_BACKOFF = {
  initialMs: LEASE_CONTENTION_RETRY_MS,
  maxMs: 250,
  factor: 1.5,
  jitter: 0.25,
} as const;

export type AurotroneStateLeaseOwnerIdentity = AurotroneStateLeaseIdentity &
  Parameters<typeof createAurotroneStateLeaseLostError>[0] & { leaseLabel: string };

export function createAurotroneStateLeaseLostErrorFromDatabase(
  identity: AurotroneStateLeaseOwnerIdentity,
  database: AurotroneStateLeaseDatabase,
  cause?: unknown,
) {
  let loss;
  try {
    loss = readLeaseDatabase(database, (db) => readAurotroneStateLeaseLoss(db, identity));
  } catch {}
  return createAurotroneStateLeaseLostError(identity, cause, loss);
}

export function renewAurotroneStateLease(
  params: AurotroneStateLeaseOwnerIdentity & {
    database: AurotroneStateLeaseDatabase;
    operationLabel: string;
    leaseMs: number;
  },
): number {
  return withLeaseWriteTransaction(
    params.database,
    params.operationLabel === "state.lease" ? "state.lease.renew" : params.operationLabel,
    (db) => {
      const expiresAt = renewAurotroneStateLeaseInTransaction(db, params, params.leaseMs);
      if (expiresAt === undefined) {
        throw createAurotroneStateLeaseLostError(
          params,
          undefined,
          readAurotroneStateLeaseLoss(db, params),
        );
      }
      return expiresAt;
    },
  );
}

export function renewAurotroneStateLeaseForHandoff(
  params: Parameters<typeof renewAurotroneStateLease>[0],
): number {
  try {
    return renewAurotroneStateLease(params);
  } catch (error) {
    if (!isSqliteLockError(error)) {
      throw error;
    }
    return verifyAurotroneStateLeaseOwnership(params);
  }
}

function assertAurotroneStateLeaseOwnedInDatabase(
  database: EngineConnection,
  params: AurotroneStateLeaseOwnerIdentity,
): number {
  const expiresAt = readAurotroneStateLeaseExpiry(database, params);
  if (expiresAt === undefined) {
    throw createAurotroneStateLeaseLostError(
      params,
      undefined,
      readAurotroneStateLeaseLoss(database, params),
    );
  }
  return expiresAt;
}

export function verifyAurotroneStateLeaseOwnership(
  params: AurotroneStateLeaseOwnerIdentity & {
    database?: AurotroneStateLeaseDatabase;
    transaction?: EngineConnection;
  },
): number {
  try {
    if (params.transaction) {
      return assertAurotroneStateLeaseOwnedInDatabase(params.transaction, params);
    }
    const database = params.database;
    if (!database) {
      throw new Error("state lease ownership check requires a database");
    }
    const read = () =>
      readLeaseDatabase(database, (db) => assertAurotroneStateLeaseOwnedInDatabase(db, params));
    const maintenance = getAurotroneDatabaseMaintenanceScope();
    if (isStatePostgres() && maintenance?.ownsSchemaMaintenance) {
      maintenance.assertAdmission();
    }
    return withEngineStoreAdmission(read);
  } catch (error) {
    throw toAurotroneStateLeaseVerificationError(params, error);
  }
}

export async function prepareAurotroneStateLeaseVerification(
  native: AurotroneStateLeaseNativeSource | undefined,
  identity: AurotroneStateLeaseOwnerIdentity,
) {
  const opened = native?.database;
  if (!native || !opened || native.context.maintenanceScope || isPostgresSqlConnection(opened.db)) {
    return undefined;
  }
  const database = opened.db;
  const releaseIdle = retainAurotroneStateDatabaseForIdle(opened);
  let retained = false;
  try {
    const source = native.context;
    const access = await captureStateDatabaseAccess(source.admission.databasePath);
    const owner = access.processOwner;
    if (owner?.role !== "gateway") {
      return undefined;
    }
    const assertAccess = await access.prepareAccess();
    const revision = prepareSqliteDatabaseScopedWriteRevisionForPath(
      source.admission.databasePath,
      [stateLeaseWriteScope(identity)],
    );
    if (!revision) {
      return undefined;
    }
    let epoch: number | undefined;
    let expiresAt = 0;
    retained = true;
    return {
      verify() {
        source.admission.assertCurrent();
        owner.assertCurrent();
        assertAccess();
        const before = !database.isOpen || database.isTransaction ? undefined : revision.read();
        if (before !== undefined && before === epoch && Date.now() < expiresAt) {
          return;
        }
        epoch = undefined;
        const verifiedExpiry = verifyAurotroneStateLeaseOwnership({
          ...identity,
          transaction: database,
        });
        if (before !== undefined && before === revision.read()) {
          epoch = before;
          expiresAt = verifiedExpiry;
        }
      },
      release() {
        try {
          revision.release();
        } finally {
          releaseIdle();
        }
      },
    };
  } finally {
    if (!retained) {
      releaseIdle();
    }
  }
}

export function releaseAurotroneStateLease(
  params: AurotroneStateLeaseOwnerIdentity & {
    database: AurotroneStateLeaseDatabase;
    operationLabel: string;
  },
): void {
  withLeaseWriteTransaction(
    params.database,
    params.operationLabel === "state.lease" ? "state.lease.release" : params.operationLabel,
    (db) => releaseAurotroneStateLeaseInTransaction(db, params),
    0,
    true,
  );
}

export async function releaseAurotroneStateLeaseBestEffort(
  params: Parameters<typeof releaseAurotroneStateLease>[0],
  execute?: () => Promise<void>,
): Promise<void> {
  const startedAt = performance.now();
  let attempt = 0;
  while (true) {
    try {
      if (execute) {
        await execute();
      } else {
        releaseAurotroneStateLease(params);
      }
      return;
    } catch (error) {
      const now = performance.now();
      const lockContention = isSqliteLockError(error);
      const deadline =
        startedAt +
        (lockContention ? AUROTRONE_SQLITE_BUSY_TIMEOUT_MS : LEASE_CONTENTION_RETRY_TIMEOUT_MS);
      if ((!lockContention && !isStateDatabaseMaintenanceContention(error)) || now >= deadline) {
        if (execute || isStateDatabaseMaintenanceContention(error)) {
          throw error;
        }
        return;
      }
      attempt += 1;
      await sleep(Math.min(deadline - now, computeBackoff(STATE_LEASE_WRITE_BACKOFF, attempt)));
    }
  }
}
