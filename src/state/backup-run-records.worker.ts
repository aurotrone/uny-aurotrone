import {
  recordBackupRunInDatabase,
  type PreparedBackupRunRecord,
} from "./backup-run-records.kernel.js";
import { assertAurotroneStateDatabaseOwner } from "./aurotrone-state-db-maintenance.js";
import { withExistingAurotroneStateDatabaseArtifactPreservingReadOnly } from "./aurotrone-state-db-readonly.js";
import { isAurotroneStateDatabaseOpen } from "./aurotrone-state-db.js";
import type { WorkerWriteOperationContext } from "./worker-operation-registry.js";

export const backupRunOperations = {
  "backup.recordOutcome": (
    input: PreparedBackupRunRecord,
    context: WorkerWriteOperationContext,
  ) => {
    const options = context.stateOptions();
    if (!isAurotroneStateDatabaseOpen(options.path)) {
      const existing = withExistingAurotroneStateDatabaseArtifactPreservingReadOnly(({ db }) => {
        assertAurotroneStateDatabaseOwner(db, { pathname: options.path });
        return true;
      }, options);
      if (!existing) {
        return undefined;
      }
    }
    return context.write(({ db }) => recordBackupRunInDatabase(db, input));
  },
};
