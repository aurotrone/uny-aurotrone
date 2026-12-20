import {
  encodeAurotroneStateWorkerError,
  type AurotroneStateWorkerErrorPayload,
} from "../state/aurotrone-state-worker-error.js";
import type { EngineConnection } from "./sql-connection.js";
import { assertTransactionUsable } from "./sqlite-transaction.js";

export function encodeSqliteWorkerDomainError(
  database: EngineConnection,
  error: unknown,
): AurotroneStateWorkerErrorPayload {
  assertTransactionUsable(database);
  if (!database.isOpen || database.isTransaction) {
    throw error;
  }
  const failure = encodeAurotroneStateWorkerError(error, { includeOrdinary: true });
  if (!failure) {
    throw error;
  }
  return failure;
}
