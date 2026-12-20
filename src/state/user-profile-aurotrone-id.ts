import { executeExistingAurotroneStateRead } from "./aurotrone-state-db-readonly.js";
import type { AurotroneStateDatabaseOptions } from "./aurotrone-state-db.js";
import type { AurotroneIdUserProfiles } from "./user-profile-aurotrone-id.types.js";

export {
  ensureCanonicalUserProfileForAurotroneIdIdentity,
  linkCanonicalAurotroneIdUserProfile,
  unlinkCanonicalAurotroneIdUserProfile,
} from "./user-profile-writes.js";

export async function readAurotroneIdInviteProfiles(
  options: Pick<AurotroneStateDatabaseOptions, "path" | "env"> = {},
): Promise<Array<{ id: string; displayName: string | null }>> {
  const reply = await executeExistingAurotroneStateRead(
    options,
    { type: "userProfiles.openAuroId.inviteCandidates", input: {} },
    { current: true },
  );
  return reply?.profiles ?? [];
}

export async function readAurotroneIdUserProfiles(
  accountIds: readonly string[],
  options: Pick<AurotroneStateDatabaseOptions, "path" | "env"> = {},
): Promise<AurotroneIdUserProfiles> {
  if (!accountIds.length) {
    return {};
  }
  const reply = await executeExistingAurotroneStateRead(
    options,
    { type: "userProfiles.openAuroId.read", input: { accountIds: [...accountIds] } },
    { current: true },
  );
  return reply?.profiles ?? {};
}

export async function readAurotroneIdLinkedProfile(
  accountId: string,
  options: Pick<AurotroneStateDatabaseOptions, "path" | "env"> = {},
): Promise<{ profileId: string; updatedAt: number } | null> {
  const reply = await executeExistingAurotroneStateRead(
    options,
    { type: "userProfiles.openAuroId.linkedProfile", input: { accountId } },
    { current: true },
  );
  return reply?.profile ?? null;
}

export async function readAurotroneIdLinksOfProfile(
  profileId: string,
  options: Pick<AurotroneStateDatabaseOptions, "path" | "env"> = {},
): Promise<Array<{ accountId: string; email: string | null }>> {
  const reply = await executeExistingAurotroneStateRead(
    options,
    { type: "userProfiles.openAuroId.linksOf", input: { profileId } },
    { current: true },
  );
  return reply?.links ?? [];
}
