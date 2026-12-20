import { routeLogsToStderr } from "../logging/console.js";
import type { AurotroneStateOwnershipWorkerReply } from "./aurotrone-state-ownership-worker.js";
import {
  inspectAurotroneStateOwnershipInProcess,
  type AurotroneExternalStateOwnership,
} from "./aurotrone-state-ownership.js";
import { encodeAurotroneStateWorkerError } from "./aurotrone-state-worker-error.js";

function inspect(databasePath: string | undefined): AurotroneStateOwnershipWorkerReply {
  try {
    if (!databasePath) {
      throw new Error("Shared-state ownership worker requires a database path");
    }
    const ownership: AurotroneExternalStateOwnership | null =
      inspectAurotroneStateOwnershipInProcess(databasePath);
    return { ok: true, ownershipJson: JSON.stringify(ownership) };
  } catch (error) {
    const workerError = encodeAurotroneStateWorkerError(error, { includeOrdinary: true });
    if (!workerError) {
      throw error;
    }
    return { ok: false, workerError };
  }
}

routeLogsToStderr();
process.stdout.write(JSON.stringify(inspect(process.argv[2])));
