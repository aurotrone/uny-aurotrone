import { serveWorkerTasks } from "../../infra/worker-task-server.js";
import { AsyncWorkScope } from "../../shared/async-work-scope.js";
import {
  openAurotroneStateDatabase,
  runAurotroneStateWriteTransaction,
} from "../../state/aurotrone-state-db.js";
import { captureAuthProfileCredentialCommits } from "../../state/user-model-account-authority.js";
import { withWorkerAuthProfileWrites } from "../auth-profiles/runtime-scope.js";
import { writeAuthProfileJsonCell } from "../auth-profiles/sqlite-json-write.js";
import type { AuthProfileStore } from "../auth-profiles/types.js";

serveWorkerTasks(async (value) => {
  const input = value as { path: string; store: AuthProfileStore };
  const captured = await captureAuthProfileCredentialCommits(async () => {
    const work = new AsyncWorkScope();
    try {
      return withWorkerAuthProfileWrites(process.env, work, () =>
        work.run(() => {
          const database = openAurotroneStateDatabase({ path: input.path });
          runAurotroneStateWriteTransaction(
            () => writeAuthProfileJsonCell(database.db, "store", "shared-state", input.store),
            { database },
          );
          return { status: "failed" as const, error: "catalog failed after credential refresh" };
        }),
      );
    } finally {
      await work.drain();
    }
  });
  return { ...captured.result, authCredentials: captured.receipts };
});
