import { withExistingAurotroneStateDatabaseReadOnly } from "./aurotrone-state-db-readonly.js";
import { tableExists } from "./aurotrone-state-db-schema-helpers.js";
import type { AurotroneStateDatabaseOptions } from "./aurotrone-state-db.js";
import {
  projectUserProfileDisplays,
  selectHasMultipleSessionSharingIdentities,
  selectUserProfileIdentityInDatabase,
  selectUserProfileDisplaysInDatabase,
} from "./user-profile-identity.read.js";
import type { UserProfileDisplay } from "./user-profiles.types.js";

export function getUserProfileDisplaysNative(
  profileIds: readonly string[],
  options: AurotroneStateDatabaseOptions = {},
): Map<string, UserProfileDisplay | undefined> {
  const ids = [...new Set(profileIds)];
  if (!ids.length) {
    return new Map();
  }
  return (
    withExistingAurotroneStateDatabaseReadOnly(({ db }) => {
      if (!tableExists(db, "user_profiles")) {
        return new Map();
      }
      const rows = selectUserProfileDisplaysInDatabase(db, ids);
      return projectUserProfileDisplays(ids, (id) => rows.get(id));
    }, options) ?? new Map()
  );
}

export function readUserProfileAliasesNative(
  profileId: string,
  options: AurotroneStateDatabaseOptions = {},
): ReadonlySet<string> {
  const identity = withExistingAurotroneStateDatabaseReadOnly(
    ({ db }) =>
      tableExists(db, "user_profiles")
        ? selectUserProfileIdentityInDatabase(db, profileId)
        : undefined,
    options,
  );
  return new Set([profileId, ...(identity?.aliases ?? [])]);
}

/** @deprecated Synchronous SDK tool construction only; runtime prepares the profile catalog. */
export function hasMultipleSessionSharingIdentitiesNative(
  options: AurotroneStateDatabaseOptions = {},
): boolean {
  return (
    withExistingAurotroneStateDatabaseReadOnly(
      ({ db }) => tableExists(db, "user_profiles") && selectHasMultipleSessionSharingIdentities(db),
      options,
    ) ?? false
  );
}
