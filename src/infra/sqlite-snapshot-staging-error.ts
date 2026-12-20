import {
  hydrateAurotroneStateWorkerError,
  retainAurotroneStateWorkerErrorPayload,
  type AurotroneStateWorkerErrorPayload,
} from "../state/aurotrone-state-worker-error.js";
import { SqliteSnapshotDirectoryBusyError } from "./sqlite-lifecycle-errors.js";

export function decodeSqliteSnapshotStagingError(
  payload: AurotroneStateWorkerErrorPayload | undefined,
): Error {
  const remote = new Error("SQLite snapshot staging failed");
  // SAFETY: The bundled staging worker encodes this private native-resource failure.
  retainAurotroneStateWorkerErrorPayload(remote, payload as AurotroneStateWorkerErrorPayload);
  const error = hydrateAurotroneStateWorkerError(remote, { includeOrdinary: true });
  return error.name === "SqliteSnapshotDirectoryBusyError"
    ? new SqliteSnapshotDirectoryBusyError(error.message, { cause: error.cause })
    : error;
}
