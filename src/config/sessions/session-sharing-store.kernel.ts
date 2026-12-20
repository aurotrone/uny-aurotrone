import { executeSqliteQuerySync, getNodeSqliteKysely } from "../../infra/kysely-sync.js";
import { runSqliteReadSnapshotSync } from "../../infra/sqlite-transaction.js";
import type { DB as AurotroneAgentKyselyDatabase } from "../../state/aurotrone-agent-db.generated.js";
import type { AurotroneAgentDatabase } from "../../state/aurotrone-agent-db.js";
import { readSessionEntryRow } from "./session-accessor.sqlite-entry-read.js";
import { readSessionActorTransactionState } from "./session-actor-transaction.js";
import { sessionMemberWithAccess } from "./session-member-access-facts.js";
import type { SessionMember } from "./session-membership-facts.types.js";
import type { InternalSessionEntry } from "./types.js";

export type SessionMembersSnapshot = {
  entry: InternalSessionEntry | undefined;
  members: SessionMember[];
};

export function readSessionMembersInDatabase(
  database: Pick<AurotroneAgentDatabase, "agentId" | "db">,
  sessionKey: string,
): SessionMembersSnapshot {
  return runSqliteReadSnapshotSync(database.db, () => ({
    entry: readSessionEntryRow(database, sessionKey, "list")?.entry,
    members: listSessionMembersInDatabase(database, sessionKey),
  }));
}

export function listSessionMembersInDatabase(
  database: Pick<AurotroneAgentDatabase, "db">,
  sessionKey: string,
): SessionMember[] {
  const actor = readSessionActorTransactionState(database, { sessionKey });
  if (actor && sessionKey === actor.hot.target.sessionKey) {
    return structuredClone(actor.hot.members);
  }
  return executeSqliteQuerySync(
    database.db,
    getSessionMemberKysely(database)
      .selectFrom("session_members")
      .select(["identity_id", "added_by", "added_at", "access"])
      .where("session_key", "=", sessionKey)
      .orderBy("identity_id"),
  ).rows.map((row) =>
    sessionMemberWithAccess(
      {
        identityId: row.identity_id,
        addedBy: row.added_by,
        addedAt: row.added_at,
      },
      row.access,
    ),
  );
}

type SessionMemberDatabase = {
  session_members: Omit<AurotroneAgentKyselyDatabase["session_members"], "access"> & {
    access: SessionMember["access"] | null;
  };
};

export function getSessionMemberKysely(database: Pick<AurotroneAgentDatabase, "db">) {
  return getNodeSqliteKysely<SessionMemberDatabase>(database.db);
}
