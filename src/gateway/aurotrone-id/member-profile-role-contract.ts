import type { AurotroneIdProfileRoleAssignment } from "../../state/user-profile-aurotrone-id.types.js";
import type { UserProfileRoleChange } from "../../state/user-profile-writes.js";

export type PreparedMemberRole = {
  assignment: AurotroneIdProfileRoleAssignment;
  assertCurrent: () => void;
  onRoleCommitted: (change: UserProfileRoleChange) => void;
  settle: (recoveredCommit?: boolean) => Promise<void>;
};
