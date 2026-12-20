import { createSqliteWorkerOperationAdmission } from "../infra/sqlite-worker-operation-admission.js";
import { releaseAgentDatabaseHeldAdmission } from "./agent-database-admission.js";
import type { AgentDeletionRecoveryHoldPredicate } from "./agent-deletion-journal-recovery.kernel.js";
import { captureAurotroneStateWorkerContext } from "./aurotrone-state-worker-context.js";
import { runAurotroneStateWorkerOperation } from "./aurotrone-state-worker-store.js";

export async function resolveAgentDeletionRecoveryHoldsInWorker(
  predicate: AgentDeletionRecoveryHoldPredicate,
  paths: string[],
  assertCurrent: () => void,
): Promise<void> {
  const context = captureAurotroneStateWorkerContext();
  const input = { predicate, paths };
  await runAurotroneStateWorkerOperation(
    context,
    (scope) => scope.execute({ type: "agentRecovery.resolveHolds", input }),
    {
      assertCurrent,
      createAdmission: () => ({
        nativeLocations: [context.admission.databasePath],
        admission: createSqliteWorkerOperationAdmission((request, grant) => {
          if (request.stage !== "transaction" && request.stage !== "commit") {
            throw new Error("Agent recovery requires transaction admission");
          }
          context.admission.assertCurrent();
          assertCurrent();
          grant();
        }),
      }),
    },
  );
  releaseAgentDatabaseHeldAdmission(paths, { env: context.environment });
}
