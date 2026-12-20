import { safeParseJsonRecord } from "@aurotrone/normalization-core/json-coercion";
import { isRecord } from "@aurotrone/normalization-core/record-coerce";
import {
  executeSqliteQuerySync,
  executeSqliteQueryTakeFirstSync,
  getNodeSqliteKysely,
} from "../infra/kysely-sync.js";
import type { EngineConnection } from "../infra/sql-connection.js";
import { withSqliteDatabaseWriteScope } from "../infra/sqlite-database-admission.js";
import {
  parseStateLeaseProcessOwner,
  readStateLeaseProcessOwnerStatus,
  type StateLeaseProcessOwner,
} from "../infra/state-lease-process-owner.js";
import { StateLeaseLossSchema, type StateLeaseLoss } from "../shared/state-lease-loss.js";
import type { DB } from "./aurotrone-state-db.generated.js";
import type {
  AurotroneStateLeaseIdentity,
  AurotroneStateLeaseAcquisition,
} from "./aurotrone-state-lease.types.js";

type LeaseDatabase = Pick<DB, "state_leases">;

export function stateLeaseWriteScope(
  identity: Pick<AurotroneStateLeaseIdentity, "scope" | "key">,
): string {
  return JSON.stringify(["state-lease", identity.scope, identity.key]);
}

export function patchAurotroneStateLeasePayloadInTransaction(
  db: EngineConnection,
  identity: AurotroneStateLeaseIdentity,
  fields: Record<string, unknown>,
): boolean {
  return withSqliteDatabaseWriteScope(db, [stateLeaseWriteScope(identity)], () => {
    const row = readAurotroneStateLease(db, identity);
    const payload = row?.owner === identity.owner && safeParseJsonRecord(row.payloadJson ?? "");
    if (!payload) {
      return false;
    }
    const result = executeSqliteQuerySync(
      db,
      getNodeSqliteKysely<LeaseDatabase>(db)
        .updateTable("state_leases")
        .set({ payload_json: JSON.stringify({ ...payload, ...fields }) })
        .where("scope", "=", identity.scope)
        .where("lease_key", "=", identity.key)
        .where("owner", "=", identity.owner),
    );
    return result.numAffectedRows === 1n;
  });
}

export function acquireAurotroneStateLeaseInTransaction(
  db: EngineConnection,
  identity: AurotroneStateLeaseIdentity,
  leaseMs: number,
  payloadJson: string | null = null,
  nowMs?: number,
): AurotroneStateLeaseAcquisition {
  return withSqliteDatabaseWriteScope(
    db,
    [stateLeaseWriteScope(identity)],
    (): AurotroneStateLeaseAcquisition => {
      const now = nowMs ?? Date.now();
      const kysely = getNodeSqliteKysely<LeaseDatabase>(db);
      executeSqliteQuerySync(
        db,
        kysely
          .deleteFrom("state_leases")
          .where("scope", "=", identity.scope)
          .where("lease_key", "=", identity.key)
          .where("expires_at", "<=", now),
      );
      const expiresAt = now + leaseMs;
      const inserted = executeSqliteQuerySync(
        db,
        kysely
          .insertInto("state_leases")
          .values({
            scope: identity.scope,
            lease_key: identity.key,
            owner: identity.owner,
            expires_at: expiresAt,
            heartbeat_at: now,
            payload_json: payloadJson,
            created_at: now,
            updated_at: now,
          })
          .onConflict((conflict) => conflict.columns(["scope", "lease_key"]).doNothing()),
      );
      if (inserted.numAffectedRows === 1n) {
        return { kind: "acquired", expiresAt };
      }
      const held = readAurotroneStateLease(db, identity);
      if (!held) {
        throw new Error("Conflicting state lease disappeared inside its acquisition transaction");
      }
      return {
        kind: "held",
        holder: { owner: held.owner, epoch: held.createdAt, expiresAt: held.expiresAt },
      };
    },
  );
}

export function readAurotroneStateLease(
  db: EngineConnection,
  identity: Pick<AurotroneStateLeaseIdentity, "scope" | "key">,
) {
  return executeSqliteQueryTakeFirstSync(
    db,
    getNodeSqliteKysely<LeaseDatabase>(db)
      .selectFrom("state_leases")
      .select([
        "owner",
        "created_at as createdAt",
        "expires_at as expiresAt",
        "heartbeat_at as heartbeatAt",
        "payload_json as payloadJson",
      ])
      .where("scope", "=", identity.scope)
      .where("lease_key", "=", identity.key),
  );
}

export function readAurotroneStateLeaseLoss(
  db: EngineConnection,
  identity: AurotroneStateLeaseIdentity,
): StateLeaseLoss | undefined {
  try {
    const row = readAurotroneStateLease(db, identity);
    const now = Date.now();
    const loss = !row
      ? { reason: "missing" }
      : row.owner !== identity.owner
        ? { reason: "replaced", owner: "[redacted]" }
        : row.expiresAt !== null && row.heartbeatAt !== null && row.expiresAt <= now
          ? {
              reason: "expired",
              expiresAt: row.expiresAt,
              expiredByMs: now - row.expiresAt,
              heartbeatAgeMs: Math.max(0, now - row.heartbeatAt),
            }
          : undefined;
    return StateLeaseLossSchema.safeParse(loss).data;
  } catch {
    return undefined;
  }
}

export function reclaimDeadAurotroneStateLeaseInTransaction(
  db: EngineConnection,
  identity: Pick<AurotroneStateLeaseIdentity, "scope" | "key">,
) {
  const existing = readAurotroneStateLease(db, identity);
  if (
    existing &&
    readStateLeaseProcessOwnerStatus(parseStateLeaseProcessOwner(existing.payloadJson)) === "dead"
  ) {
    releaseAurotroneStateLeaseInTransaction(db, { ...identity, owner: existing.owner });
    return undefined;
  }
  return existing;
}

export function readAurotroneStateLeaseExpiry(
  db: EngineConnection,
  identity: AurotroneStateLeaseIdentity,
  nowMs?: number,
): number | undefined {
  return executeSqliteQueryTakeFirstSync(
    db,
    getNodeSqliteKysely<LeaseDatabase>(db)
      .selectFrom("state_leases")
      .select("expires_at")
      .where("scope", "=", identity.scope)
      .where("lease_key", "=", identity.key)
      .where("owner", "=", identity.owner)
      .where("expires_at", ">", nowMs ?? Date.now())
      .$narrowType<{ expires_at: number }>(),
  )?.expires_at;
}

function repairMissingProcessStartTime(
  db: EngineConnection,
  identity: AurotroneStateLeaseIdentity,
  processOwner: StateLeaseProcessOwner | undefined,
): string | undefined {
  if (processOwner?.startedAt == null) {
    return undefined;
  }
  const row = readAurotroneStateLease(db, identity);
  const recorded = parseStateLeaseProcessOwner(row?.payloadJson ?? null);
  if (
    row?.owner !== identity.owner ||
    recorded?.startedAt !== null ||
    recorded.pid !== processOwner.pid ||
    recorded.host !== processOwner.host ||
    !row.payloadJson
  ) {
    return undefined;
  }
  const payload: unknown = JSON.parse(row.payloadJson);
  if (!isRecord(payload) || !isRecord(payload.owner)) {
    return undefined;
  }
  return JSON.stringify({
    ...payload,
    owner: { ...payload.owner, startedAt: processOwner.startedAt },
  });
}

export function renewAurotroneStateLeaseInTransaction(
  db: EngineConnection,
  identity: AurotroneStateLeaseIdentity,
  leaseMs: number,
  processOwner?: StateLeaseProcessOwner,
  nowMs?: number,
): number | undefined {
  return withSqliteDatabaseWriteScope(db, [stateLeaseWriteScope(identity)], () => {
    const now = nowMs ?? Date.now();
    const expiresAt = now + leaseMs;
    const payloadJson = repairMissingProcessStartTime(db, identity, processOwner);
    const result = executeSqliteQuerySync(
      db,
      getNodeSqliteKysely<LeaseDatabase>(db)
        .updateTable("state_leases")
        .set({
          expires_at: expiresAt,
          heartbeat_at: now,
          updated_at: now,
          ...(payloadJson === undefined ? {} : { payload_json: payloadJson }),
        })
        .where("scope", "=", identity.scope)
        .where("lease_key", "=", identity.key)
        .where("owner", "=", identity.owner)
        .where("expires_at", ">", now),
    );
    return result.numAffectedRows === 1n ? expiresAt : undefined;
  });
}

export function renewAurotroneStateLeaseUnderWriteFence(
  db: EngineConnection,
  identity: AurotroneStateLeaseIdentity,
  acquiredAt: number,
  leaseMs: number,
): number | undefined {
  return withSqliteDatabaseWriteScope(db, [stateLeaseWriteScope(identity)], () => {
    const now = Date.now();
    const expiresAt = now + leaseMs;
    const result = executeSqliteQuerySync(
      db,
      getNodeSqliteKysely<LeaseDatabase>(db)
        .updateTable("state_leases")
        .set({ expires_at: expiresAt, heartbeat_at: now, updated_at: now })
        .where("scope", "=", identity.scope)
        .where("lease_key", "=", identity.key)
        .where("owner", "=", identity.owner)
        .where("created_at", "=", acquiredAt),
    );
    return result.numAffectedRows === 1n ? expiresAt : undefined;
  });
}

export function releaseAurotroneStateLeaseInTransaction(
  db: EngineConnection,
  identity: AurotroneStateLeaseIdentity,
): void {
  return withSqliteDatabaseWriteScope(db, [stateLeaseWriteScope(identity)], () => {
    executeSqliteQuerySync(
      db,
      getNodeSqliteKysely<LeaseDatabase>(db)
        .deleteFrom("state_leases")
        .where("scope", "=", identity.scope)
        .where("lease_key", "=", identity.key)
        .where("owner", "=", identity.owner),
    );
  });
}
