import type { AurotroneStateDatabaseOptions } from "../state/aurotrone-state-db.js";
import {
  readWorkspaceStateSnapshot,
  type WorkspaceStateSnapshot,
} from "./workspace-state-store.js";
import type { WorkspaceStateGuard } from "./workspace-state-store.worker-contract.js";

export async function readCanonicalWorkspaceStateSnapshot(
  dir: string,
  options: AurotroneStateDatabaseOptions = {},
  guard?: WorkspaceStateGuard,
): Promise<WorkspaceStateSnapshot> {
  const snapshot = await readWorkspaceStateSnapshot(dir, {
    ...options,
    checkLegacySources: true,
    assertCurrent: guard?.assertHost,
    filesystem: guard?.filesystem,
    stateOwnerPath: guard?.stateOwnerPath,
    recoveryHoldPredicate: guard?.recoveryHoldPredicate,
    beforeLegacyApply: guard?.beforeLegacyApply,
  });
  guard?.assertHost?.();
  return snapshot;
}
