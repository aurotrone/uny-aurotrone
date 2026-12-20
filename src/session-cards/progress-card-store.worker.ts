import type { Result } from "@aurotrone/normalization-core/result";
import { runSqliteWorkerTransactionSync } from "../infra/sqlite-transaction.js";
import { bindSqliteWorkerDatabase } from "../infra/sqlite-worker-binding.js";
import { isSqliteWorkerError, type SqliteWorkerBackend } from "../infra/sqlite-worker-contract.js";
import type { SqliteWorkerDatabaseContext } from "../infra/sqlite-worker-database-context.js";
import { encodeSqliteWorkerDomainError } from "../infra/sqlite-worker-domain-error.js";
import { AUROTRONE_SQLITE_BUSY_TIMEOUT_MS } from "../state/aurotrone-state-db-contract.js";
import type { AurotroneStateWorkerErrorPayload } from "../state/aurotrone-state-worker-error.js";
import {
  prepareSessionProgressCardWrite,
  writePreparedSessionProgressCard,
} from "./progress-card-store.js";

export type ProgressCardWorkerOperations = {
  put: {
    input: Parameters<typeof prepareSessionProgressCardWrite>[0] & { sessionKey: string };
    output: Result<
      ReturnType<typeof writePreparedSessionProgressCard>,
      AurotroneStateWorkerErrorPayload
    >;
  };
};

export function bindSqliteWorkerBackend(
  _input: undefined,
  context: SqliteWorkerDatabaseContext,
): SqliteWorkerBackend<ProgressCardWorkerOperations> {
  const db = context.database;
  return bindSqliteWorkerDatabase<ProgressCardWorkerOperations>(db, {
    execute(command) {
      const input = prepareSessionProgressCardWrite(command.input);
      try {
        const value = runSqliteWorkerTransactionSync(
          context,
          () => writePreparedSessionProgressCard(db, command.input.sessionKey, input),
          {
            databaseLabel: context.databasePath,
            operationLabel: "progress-card.put",
            busyTimeoutMs: AUROTRONE_SQLITE_BUSY_TIMEOUT_MS,
          },
        );
        return { ok: true, value };
      } catch (error) {
        if (isSqliteWorkerError(error, "closed")) {
          throw error;
        }
        return { ok: false, error: encodeSqliteWorkerDomainError(db, error) };
      }
    },
  });
}
