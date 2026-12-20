import { AsyncLocalStorage } from "node:async_hooks";
import { racePromiseWithAbortSignal } from "../../infra/abort-signal.js";
import { hasSqliteWorkerOutcomeUnknown } from "../../infra/sqlite-worker-contract.js";
import { createKeyedFifoLeaseRegistry } from "../../shared/keyed-fifo-lease.js";
import {
  createAurotroneStateLeaseAbortError,
  AurotroneStateLeaseError,
} from "../../state/aurotrone-state-lease-error.js";
import { withAurotroneStateLeaseAsync } from "../../state/aurotrone-state-lease.js";
import type { AurotroneStateAsyncLeaseContext } from "../../state/aurotrone-state-lease.js";
import type { AurotroneStateWorkerContext } from "../../state/aurotrone-state-worker-context.types.js";

const waitMs = 60_000;
const queue = createKeyedFifoLeaseRegistry(Symbol.for("aurotrone.localWorkspaceLeaseQueue"));
const current = new AsyncLocalStorage<readonly { key: string; active: boolean }[]>();

export async function withLocalWorkspaceLease<T>(
  params: { worktreeId: string; signal?: AbortSignal },
  context: AurotroneStateWorkerContext,
  run: (lease: AurotroneStateAsyncLeaseContext) => Promise<T>,
): Promise<T> {
  const key = JSON.stringify([context.admission.coordinationKey, params.worktreeId]);
  const parents = current.getStore() ?? [];
  if (parents.some((owner) => owner.active && owner.key === key)) {
    throw new AurotroneStateLeaseError(
      `Local sandbox operation already holds workspace.local-reconciliation/${params.worktreeId}; release execution custody before checkpointing this workspace`,
      { code: "AUROTRONE_STATE_LEASE_INVALID_INPUT" },
    );
  }
  const deadline = new AbortController();
  const signal = params.signal
    ? AbortSignal.any([params.signal, deadline.signal])
    : deadline.signal;
  const timeout = setTimeout(() => {
    deadline.abort(
      new AurotroneStateLeaseError(
        `Timed out after ${waitMs} ms waiting for local sandbox workspace workspace.local-reconciliation/${params.worktreeId}; retry the tool call after the current checkpoint or reconciliation finishes`,
        { code: "AUROTRONE_STATE_LEASE_HELD" },
      ),
    );
  }, waitMs);
  timeout.unref?.();
  const turn = queue.reserve([key])!;
  const owner = { key, active: true };
  try {
    await racePromiseWithAbortSignal(turn.wait(), signal, (aborted) =>
      createAurotroneStateLeaseAbortError(aborted, "acquisition", "local sandbox workspace"),
    );
    signal.throwIfAborted();
    return await withAurotroneStateLeaseAsync(
      {
        scope: "workspace.local-reconciliation",
        key: params.worktreeId,
        leaseMs: 60_000,
        waitMs,
        signal,
        leaseLabel: "local sandbox workspace",
        operationLabel: "workspace.local-reconciliation",
      },
      context,
      (lease) => {
        clearTimeout(timeout);
        return current.run([...parents, owner], () => run(lease));
      },
    );
  } catch (error) {
    if (deadline.signal.aborted && !hasSqliteWorkerOutcomeUnknown(error)) {
      throw deadline.signal.reason;
    }
    throw error;
  } finally {
    clearTimeout(timeout);
    owner.active = false;
    turn.release();
  }
}
