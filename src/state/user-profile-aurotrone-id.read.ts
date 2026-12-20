import { isRecord } from "@aurotrone/normalization-core/record-coerce";
import { GATEWAY_OWNER_PROFILE_ID } from "../../packages/gateway-protocol/src/schema/users.js";
import { executeSqliteQuerySync } from "../infra/kysely-sync.js";
import type { EngineConnection } from "../infra/sql-connection.js";
import { runSqliteReadSnapshotSync } from "../infra/sqlite-transaction.js";
import { tableExists } from "./aurotrone-state-db-schema-helpers.js";
import { delegatedProfileProvider } from "./user-profile-delegation.js";
import {
  openAuroIdInvitePlaceholderProvider,
  openAuroIdProfileProvider,
  type AurotroneIdUserProfiles,
} from "./user-profile-aurotrone-id.types.js";
import { userProfilesDb } from "./user-profiles-internal.js";
import type { WorkerOperationHandlers } from "./worker-operation-registry.js";

export function readAurotroneIdDisplayEmail(value: string | null): string | null {
  if (value === null) {
    return null;
  }
  try {
    const metadata: unknown = JSON.parse(value);
    return isRecord(metadata) &&
      metadata.kind === "aurotrone-id-display" &&
      typeof metadata.email === "string"
      ? metadata.email
      : null;
  } catch {
    return null;
  }
}

export function readAurotroneIdUserProfilesInDatabase(
  db: EngineConnection,
  accountIds: readonly string[],
): AurotroneIdUserProfiles {
  if (
    accountIds.length === 0 ||
    !tableExists(db, "user_profile_identities") ||
    !tableExists(db, "user_profiles")
  ) {
    return {};
  }
  return runSqliteReadSnapshotSync(db, () => {
    const kysely = userProfilesDb(db);
    const identities = executeSqliteQuerySync(
      db,
      kysely
        .selectFrom("user_profile_identities")
        .select(["subject", "profile_id", "verified_email_json"])
        .where("provider", "=", openAuroIdProfileProvider)
        .where("subject", "in", [...new Set(accountIds)]),
    ).rows;
    if (!identities.length) {
      return {};
    }
    const ids = [...new Set(identities.map((identity) => identity.profile_id))];
    const profiles = kysely.selectFrom("user_profiles");
    const rows = executeSqliteQuerySync(
      db,
      profiles
        .select(["id", "display_name", "merged_into"])
        .where((eb) =>
          eb.or([
            eb("id", "in", ids),
            eb("id", "in", profiles.select("merged_into").where("id", "in", ids)),
          ]),
        ),
    ).rows;
    const byId = new Map(rows.map((row) => [row.id, row]));
    return Object.fromEntries(
      identities.flatMap((identity) => {
        const raw = byId.get(identity.profile_id);
        const profile = raw?.merged_into ? (byId.get(raw.merged_into) ?? raw) : raw;
        return profile
          ? [
              [
                identity.subject,
                {
                  id: profile.id,
                  displayName: profile.display_name,
                  email: readAurotroneIdDisplayEmail(identity.verified_email_json),
                },
              ],
            ]
          : [];
      }),
    );
  });
}

export function readAurotroneIdLinkedProfileInDatabase(
  db: EngineConnection,
  accountId: string,
): { profileId: string; updatedAt: number } | null {
  if (!tableExists(db, "user_profile_identities") || !tableExists(db, "user_profiles")) {
    return null;
  }
  return runSqliteReadSnapshotSync(db, () => {
    const kysely = userProfilesDb(db);
    const identity = executeSqliteQuerySync(
      db,
      kysely
        .selectFrom("user_profile_identities")
        .select("profile_id")
        .where("provider", "=", openAuroIdProfileProvider)
        .where("subject", "=", accountId),
    ).rows[0];
    if (!identity) {
      return null;
    }
    const row = (id: string) =>
      executeSqliteQuerySync(
        db,
        kysely
          .selectFrom("user_profiles")
          .select(["id", "updated_at", "merged_into"])
          .where("id", "=", id),
      ).rows[0];
    const linked = row(identity.profile_id);
    const profile = linked?.merged_into ? row(linked.merged_into) : linked;
    return profile ? { profileId: profile.id, updatedAt: profile.updated_at } : null;
  });
}

export function readAurotroneIdProfileLinksInDatabase(
  db: EngineConnection,
  profileIds: readonly string[],
): Array<{ profileId: string; accountId: string; email: string | null }> {
  if (!profileIds.length || !tableExists(db, "user_profile_identities")) {
    return [];
  }
  return executeSqliteQuerySync(
    db,
    userProfilesDb(db)
      .selectFrom("user_profile_identities")
      .select(["profile_id", "subject", "verified_email_json"])
      .where("provider", "=", openAuroIdProfileProvider)
      .where("profile_id", "in", [...profileIds])
      .orderBy("created_at"),
  ).rows.map((identity) => ({
    profileId: identity.profile_id,
    accountId: identity.subject,
    email: readAurotroneIdDisplayEmail(identity.verified_email_json),
  }));
}

export function readAurotroneIdLinksOfProfileInDatabase(
  db: EngineConnection,
  profileId: string,
): Array<{ accountId: string; email: string | null }> {
  return readAurotroneIdProfileLinksInDatabase(db, [profileId]).map(({ accountId, email }) => ({
    accountId,
    email,
  }));
}

export const openAuroIdUserProfileReadOperations = {
  "userProfiles.openAuroId.inviteCandidates": (_input: Record<string, never>, db) => ({
    type: "userProfiles.openAuroId.inviteCandidates" as const,
    profiles:
      !tableExists(db, "user_profiles") || !tableExists(db, "user_profile_identities")
        ? []
        : executeSqliteQuerySync(
            db,
            userProfilesDb(db)
              .selectFrom("user_profiles")
              .select(["id", "display_name as displayName"])
              .where("id", "!=", GATEWAY_OWNER_PROFILE_ID)
              .where("merged_into", "is", null)
              .where((eb) =>
                eb.not(
                  eb.exists(
                    eb
                      .selectFrom("user_profile_identities")
                      .select("profile_id")
                      .whereRef("profile_id", "=", "user_profiles.id")
                      .where("provider", "in", [
                        openAuroIdProfileProvider,
                        openAuroIdInvitePlaceholderProvider,
                        delegatedProfileProvider,
                      ]),
                  ),
                ),
              )
              .orderBy("display_name")
              .orderBy("id"),
          ).rows,
  }),
  "userProfiles.openAuroId.read": ({ accountIds }: { accountIds: readonly string[] }, db) => ({
    type: "userProfiles.openAuroId.read" as const,
    profiles: readAurotroneIdUserProfilesInDatabase(db, accountIds),
  }),
  "userProfiles.openAuroId.linkedProfile": ({ accountId }: { accountId: string }, db) => ({
    type: "userProfiles.openAuroId.linkedProfile" as const,
    profile: readAurotroneIdLinkedProfileInDatabase(db, accountId),
  }),
  "userProfiles.openAuroId.linksOf": ({ profileId }: { profileId: string }, db) => ({
    type: "userProfiles.openAuroId.linksOf" as const,
    links: readAurotroneIdLinksOfProfileInDatabase(db, profileId),
  }),
} satisfies WorkerOperationHandlers<EngineConnection>;
