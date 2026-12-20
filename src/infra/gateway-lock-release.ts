import type { AurotroneDatabaseMaintenanceScope } from "../state/aurotrone-state-db-async-lifecycle.js";
import {
  joinAurotroneStateDatabaseBorrowers,
  releaseAurotroneStateDatabaseCustody,
} from "../state/aurotrone-state-db-cache.js";
import type { GatewayLockRole } from "./gateway-lock-payload.js";
import type { GatewayOwnerLease } from "./gateway-owner-lease.js";

export async function drainGatewayLockResources(
  lease: GatewayOwnerLease | undefined,
  maintenance: Pick<AurotroneDatabaseMaintenanceScope, "close"> | undefined,
  role: GatewayLockRole,
): Promise<void> {
  if (role !== "gateway") {
    await lease?.release();
    await maintenance?.close();
    return;
  }
  await joinAurotroneStateDatabaseBorrowers();
  await maintenance?.close();
  await releaseAurotroneStateDatabaseCustody(lease?.release);
}
