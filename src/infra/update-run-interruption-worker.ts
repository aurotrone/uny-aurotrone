import {
  executeExistingAurotroneStateRead,
  withArtifactPreservingStateReads,
} from "../state/aurotrone-state-db-readonly.js";
import type { AurotroneStateWorkerContext } from "../state/aurotrone-state-worker-context.types.js";
import { runAurotroneStateWorkerOperation } from "../state/aurotrone-state-worker-store.js";
import { createSqliteWorkerWriteAdmission } from "./sqlite-worker-store.js";
import type { UpdateRunLedgerOptions } from "./update-run-codec.js";
import type { InterruptedUpdateSettlement } from "./update-run-interruption-contract.js";

export async function readInterruptedUpdateCandidateAsync(
  options: UpdateRunLedgerOptions,
  context?: AurotroneStateWorkerContext,
) {
  const reply = await withArtifactPreservingStateReads(() =>
    executeExistingAurotroneStateRead(
      options,
      { type: "updateRuns.interruptedCandidate" },
      { context, preferIndependentWarmRead: true },
    ),
  );
  if (!reply) {
    return undefined;
  }
  return reply.run;
}

export function persistInterruptedUpdateObservationAsync(
  context: AurotroneStateWorkerContext,
  input: InterruptedUpdateSettlement,
  signal?: AbortSignal,
) {
  const assertCurrent = () => {
    context.admission.assertCurrent();
    signal?.throwIfAborted();
  };
  return runAurotroneStateWorkerOperation(
    context,
    (scope) => scope.execute({ type: "updateRuns.reconcileInterrupted", input }),
    {
      existingOnly: true,
      assertCurrent,
      createAdmission: createSqliteWorkerWriteAdmission(assertCurrent, [
        context.admission.databasePath,
      ]),
    },
  );
}
