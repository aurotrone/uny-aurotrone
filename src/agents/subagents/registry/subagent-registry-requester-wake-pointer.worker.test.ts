import { expect, it, vi } from "vitest";
import { sqliteWorkerOwnerProbe as probe } from "../../../infra/sqlite-worker-owner-probe.test-support.js";
import { captureAurotroneStateWorkerContext } from "../../../state/aurotrone-state-worker-context.js";
import * as stateWorker from "../../../state/aurotrone-state-worker-store.js";
import { withAurotroneTestState } from "../../../test-utils/aurotrone-test-state.js";
import { createEnteredGate } from "../../entered-gate.test-support.js";
import { createSubagentRunRecord } from "../../subagent-test-fixtures.test-helpers.js";
import { mutateRequesterCompletionBatch } from "../completion/subagent-completion-admission.store.js";
import { subagentRuns } from "./subagent-registry-memory.js";
import { mutateSubagentRuns } from "./subagent-registry-persistence.js";
import { loadSubagentRegistryFromSqlite } from "./subagent-registry-state.fixture.test-support.js";
import { withSubagentRunReadSnapshot } from "./subagent-registry-state.js";

it("publishes a selected requester wake before an overlapping row mutation plans", async () => {
  await withAurotroneTestState({ scenario: "minimal" }, async () => {
    const entry = createSubagentRunRecord({
      runId: "selected-wake",
      childSessionKey: "agent:main:subagent:selected-wake",
      requesterSessionKey: "agent:main:requester",
      endedAt: 2,
      outcome: { status: "ok" },
      completion: { required: true, resultText: "Retained result" },
      delivery: { status: "pending" },
      requesterSettleWake: { status: "pending", attemptCount: 0, rearmGeneration: 1 },
    });
    const context = captureAurotroneStateWorkerContext();
    await mutateSubagentRuns(
      [entry.runId],
      () => ({ value: undefined, postimages: new Map([[entry.runId, entry]]) }),
      { context },
    );
    const selected = await withSubagentRunReadSnapshot(
      subagentRuns,
      (snapshot) => ({ runIds: [...snapshot.keys()], sessionKeys: [] }),
      (_selection, runs) => runs.get(entry.runId),
      { runIds: new Set([entry.runId]) },
    );
    if (!selected) {
      throw new Error("Selected requester wake is unavailable");
    }
    const wakeGate = createEnteredGate();
    const ackGate = createEnteredGate();
    const held = probe.command(stateWorker, async (command, executeOptions, scope) => {
      if (command.type === "sessionDelivery.mutateSubagentCompletion") {
        await wakeGate.wait();
      }
      const receipt = await scope.execute(command, executeOptions);
      if (command.type === "subagents.persistChanges") {
        await ackGate.wait();
      }
      return receipt;
    });
    const wake = mutateRequesterCompletionBatch({
      entries: [selected],
      operation: {
        kind: "transition",
        state: { status: "dispatching", attemptCount: 1, rearmGeneration: 1 },
      },
      context,
      assertCurrent: () => {},
      onCommitted: () => {},
      onPublished: () => {},
    });
    let successor: Promise<void> | undefined;
    const successorPlanned = vi.fn();
    try {
      await Promise.race([wakeGate.entered, wake]);
      successor = mutateSubagentRuns(
        [entry.runId],
        (rows) => {
          successorPlanned();
          const current = rows.get(entry.runId)!;
          expect(current.requesterSettleWake?.status).toBe("dispatching");
          const next = { ...structuredClone(current), cleanupHandled: true };
          return { value: undefined, postimages: new Map([[next.runId, next]]) };
        },
        { context },
      );
      expect(successorPlanned).not.toHaveBeenCalled();
      wakeGate.release();
      await expect(wake).resolves.toEqual({ applied: true, publication: "published" });
      await Promise.race([ackGate.entered, successor]);
      expect(subagentRuns.get(entry.runId)?.requesterSettleWake?.status).toBe("dispatching");
      expect(selected.requesterSettleWake?.status).toBe("pending");
      ackGate.release();
      await successor;
      expect(successorPlanned).toHaveBeenCalledOnce();
      expect(subagentRuns.get(entry.runId)?.cleanupHandled).toBe(true);
      expect(loadSubagentRegistryFromSqlite().get(entry.runId)?.requesterSettleWake?.status).toBe(
        "dispatching",
      );
    } finally {
      wakeGate.release();
      ackGate.release();
      await Promise.allSettled([wake, successor]);
      held.mockRestore();
      subagentRuns.delete(entry.runId);
    }
  });
});
