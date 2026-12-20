import { createSqliteWorkerWriteAdmission } from "../infra/sqlite-worker-store.js";
import type { StateSchemaPublicationBlocker } from "./aurotrone-state-schema-publication.js";
import { captureAurotroneStateWorkerContext } from "./aurotrone-state-worker-context.js";
import { runAurotroneStateWorkerOperation } from "./aurotrone-state-worker-store.js";

export function reconcileAurotroneStateSchemaPublicationAsync(
  options: { path?: string; env?: NodeJS.ProcessEnv; signal?: AbortSignal } = {},
): Promise<StateSchemaPublicationBlocker | undefined> {
  const context = captureAurotroneStateWorkerContext(options);
  return runAurotroneStateWorkerOperation(
    context,
    (scope) => scope.execute({ type: "database.publishSchema", input: undefined }),
    {
      existingOnly: true,
      signal: options.signal,
      createAdmission: createSqliteWorkerWriteAdmission(context.admission.assertCurrent, [
        context.admission.databasePath,
      ]),
    },
  );
}
