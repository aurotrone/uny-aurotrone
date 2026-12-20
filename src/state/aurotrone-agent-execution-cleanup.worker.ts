import type { SqliteWorkerCommand } from "../infra/sqlite-worker-contract.js";
import { requestSqliteWorkerOperationAdmission } from "../infra/sqlite-worker-operation-admission.js";
import { releaseExitedAurotroneAgentDatabaseLeaseInDatabase } from "./aurotrone-agent-db-lease-rows.js";
import { requireAurotroneStateDatabaseIdentity } from "./aurotrone-state-db-cache.js";
import type { AurotroneStateDatabase } from "./aurotrone-state-db-contract.js";
import { runAurotroneStateWriteTransaction } from "./aurotrone-state-db.js";
import type { AurotroneStateWorkerCleanupOperations } from "./aurotrone-state-worker-contract.js";

export function executeAgentDatabaseCleanupCommand(
  command: SqliteWorkerCommand<
    Pick<AurotroneStateWorkerCleanupOperations, "agentDatabases.releaseExitedLease">
  >,
  database: AurotroneStateDatabase,
  env: NodeJS.ProcessEnv,
): void {
  runAurotroneStateWriteTransaction(
    (current) => {
      if (
        current.path !== command.input.sharedStatePath ||
        requireAurotroneStateDatabaseIdentity(current).key !== command.input.sharedStateIdentity
      ) {
        throw new Error("Retired agent cleanup cannot adopt a replacement shared database");
      }
      releaseExitedAurotroneAgentDatabaseLeaseInDatabase(
        current.db,
        command.input,
        command.input.outcome,
        () =>
          requestSqliteWorkerOperationAdmission({
            stage: "prepare",
            facts: "agent-integrity-invalidated",
          }),
      );
    },
    { database, path: database.path, env },
  );
}
