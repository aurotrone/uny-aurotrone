import { expect, vi } from "vitest";
import { createDeferredCore } from "../../shared/deferred.js";
import { runAurotroneStateWriteTransaction } from "../../state/aurotrone-state-db.js";
import * as heartbeatOwner from "../../state/aurotrone-state-lease-heartbeat.js";
import { releaseAurotroneStateLeaseInTransaction } from "../../state/aurotrone-state-lease-store.js";
import { WORKTREE_MUTATION_LEASE_SCOPE } from "./capacity-contract.js";

export function captureWorktreeMutationHeartbeat(): (worktreeId: string) => Promise<void> {
  const start = heartbeatOwner.startAurotroneStateLeaseHeartbeat;
  const heartbeats = new Map<
    string,
    {
      params: Parameters<typeof start>[0];
      heartbeat: ReturnType<typeof start>;
      lost: Promise<void>;
    }
  >();
  vi.spyOn(heartbeatOwner, "startAurotroneStateLeaseHeartbeat").mockImplementation((params) => {
    const lost = createDeferredCore();
    const heartbeat = start({
      ...params,
      onLost(error) {
        params.onLost(error);
        lost.resolve();
      },
    });
    if (params.identity.scope === WORKTREE_MUTATION_LEASE_SCOPE) {
      heartbeats.set(params.identity.key, { params, heartbeat, lost: lost.promise });
    }
    return heartbeat;
  });
  return async (worktreeId) => {
    const retained = heartbeats.get(worktreeId);
    if (!retained) {
      throw new Error(`Worktree mutation heartbeat is not live: ${worktreeId}`);
    }
    runAurotroneStateWriteTransaction(
      ({ db }) => releaseAurotroneStateLeaseInTransaction(db, retained.params.identity),
      { path: retained.params.path },
    );
    await expect(retained.heartbeat.verify()).rejects.toMatchObject({
      code: "AUROTRONE_STATE_LEASE_LOST",
    });
    await retained.lost;
  };
}
