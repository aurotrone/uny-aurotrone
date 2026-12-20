import { randomUUID } from "node:crypto";
import { statSync } from "node:fs";
import { stat } from "node:fs/promises";
import type { DatabaseSync } from "node:sqlite";
import { hasErrnoCode } from "../infra/errno.js";
import { sqlPublicationAnchor, type EngineConnection } from "../infra/sql-connection.js";
import { getSqliteDatabaseAdmissionIdentityForPath } from "../infra/sqlite-database-admission.js";
import {
  normalizeDatabasePath,
  readDatabasePathIdentitySync,
  resolveDatabasePathKey,
  type DatabaseFileIdentity,
} from "../infra/sqlite-worker-identity.js";
import { resolveGlobalSingleton } from "../shared/global-singleton.js";

type AgentDatabaseOwner = { db: EngineConnection };
export type AurotroneAgentDatabaseIdentity = string;

const identities = resolveGlobalSingleton(
  Symbol.for("aurotrone.agentDatabaseIdentities"),
  () =>
    new WeakMap<
      DatabaseSync,
      {
        identity: AurotroneAgentDatabaseIdentity;
        birthtime: string | undefined;
        incarnation: string;
        filename: string;
        canonicalPath: string;
        ownerDatabasePath?: string;
      }
    >(),
);

export function registerAurotroneAgentDatabaseIdentity(
  db: EngineConnection,
  ownerDatabasePath?: string,
): void {
  const anchor = sqlPublicationAnchor(db);
  const filename = normalizeDatabasePath(anchor.location() ?? "");
  const admitted = filename ? getSqliteDatabaseAdmissionIdentityForPath(filename) : undefined;
  const file = admitted
    ? { ...admitted, canonicalPath: resolveDatabasePathKey(filename) }
    : filename
      ? readDatabasePathIdentitySync(filename)
      : undefined;
  if (!file || !file.key.startsWith("file:")) {
    throw new Error("Aurotrone agent database requires a physical file for identity registration");
  }
  const identity = file.key.slice("file:".length);
  identities.set(anchor, {
    identity,
    birthtime: file.birthtime,
    incarnation: randomUUID(),
    filename,
    canonicalPath: file.canonicalPath,
    ownerDatabasePath: ownerDatabasePath ? resolveDatabasePathKey(ownerDatabasePath) : undefined,
  });
}

export function readAurotroneAgentDatabaseIdentity(database: AgentDatabaseOwner) {
  const prepared = findAurotroneAgentDatabaseIdentity(database);
  if (prepared === undefined) {
    throw new Error("Aurotrone agent database identity was not prepared at open");
  }
  return prepared;
}

export function findAurotroneAgentDatabaseIdentity(database: AgentDatabaseOwner) {
  return identities.get(sqlPublicationAnchor(database.db));
}

function currentConnectionIdentity(database: AgentDatabaseOwner) {
  const anchor = sqlPublicationAnchor(database.db);
  if (!database.db.isOpen || !anchor.isOpen) {
    return undefined;
  }
  const identity = readAurotroneAgentDatabaseIdentity(database);
  return normalizeDatabasePath(anchor.location() ?? "") === identity.filename
    ? identity
    : undefined;
}

export function isAurotroneAgentDatabasePathCurrent(
  database: AgentDatabaseOwner & { path: string },
): boolean {
  const identity = currentConnectionIdentity(database);
  if (!identity) {
    return false;
  }
  const current = statSync(database.path, { bigint: true, throwIfNoEntry: false });
  return current !== undefined && identity.identity === `${current.dev}:${current.ino}`;
}

export async function isAurotroneAgentDatabasePathCurrentAsync(
  database: AgentDatabaseOwner & { path: string },
): Promise<boolean> {
  const identity = currentConnectionIdentity(database);
  if (!identity) {
    return false;
  }
  const current = await stat(database.path, { bigint: true }).catch((error: unknown) => {
    if (hasErrnoCode(error, "ENOENT") || hasErrnoCode(error, "ENOTDIR")) {
      return undefined;
    }
    throw error;
  });
  return (
    currentConnectionIdentity(database) === identity &&
    current !== undefined &&
    identity.identity === `${current.dev}:${current.ino}`
  );
}

export function assertAurotroneAgentDatabaseIdentity(
  database: AgentDatabaseOwner & { path: string },
  expected: DatabaseFileIdentity,
): void {
  const identity = readAurotroneAgentDatabaseIdentity(database);
  if (
    `file:${identity.identity}` !== expected.key ||
    (expected.birthtime !== undefined && identity.birthtime !== expected.birthtime) ||
    !isAurotroneAgentDatabasePathCurrent(database)
  ) {
    throw new Error("Agent database changed during repair admission");
  }
}

export type AurotroneAgentDatabaseClaim = ReturnType<typeof createAurotroneAgentDatabaseClaim>;

export function createAurotroneAgentDatabaseClaim(
  database: AgentDatabaseOwner,
  release: () => void,
) {
  let released = false;
  const isCurrent = () =>
    !released && database.db.isOpen && sqlPublicationAnchor(database.db).isOpen;
  const { identity, incarnation } = readAurotroneAgentDatabaseIdentity(database);
  return {
    identity,
    incarnation,
    isCurrent,
    assertCurrent: () => {
      if (!isCurrent()) {
        throw new Error("Aurotrone agent database claim is no longer current");
      }
    },
    release: () => {
      if (!released) {
        released = true;
        release();
      }
    },
  };
}
