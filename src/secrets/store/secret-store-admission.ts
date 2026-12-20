import { createSqliteWorkerWriteAdmission } from "../../infra/sqlite-worker-store.js";
import type { AurotroneStateWorkerContext } from "../../state/aurotrone-state-worker-context.types.js";

export function secretStoreWriteAdmission(
  context: AurotroneStateWorkerContext,
  assertCallerCurrent?: () => void,
) {
  const assertCurrent = () => {
    context.admission.assertCurrent();
    assertCallerCurrent?.();
  };
  return {
    assertCurrent,
    createAdmission: createSqliteWorkerWriteAdmission(assertCurrent, [
      context.admission.databasePath,
    ]),
  };
}
