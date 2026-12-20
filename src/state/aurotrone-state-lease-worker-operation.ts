import type { AurotroneStateWorkerLeaseContext } from "./aurotrone-state-lease-context.js";
import {
  withAurotroneStateLeaseWorkerAdmission,
  withAurotroneStateLeasesWorkerAdmission,
  type AurotroneStateLeaseWorkerAuthority,
} from "./aurotrone-state-lease-worker-owner.js";
import { loadAurotroneStateLeaseWorkerStore } from "./aurotrone-state-lease-worker-storage.js";
import type { AurotroneStateLeaseIdentity } from "./aurotrone-state-lease.types.js";
import type { AurotroneStateWorkerContext } from "./aurotrone-state-worker-context.types.js";
import type { DomainScope } from "./aurotrone-state-worker-store.types.js";

export { prepareAurotroneStateLeaseStorageRuntime as prepareAurotroneStateLeaseWorkerRuntime } from "./aurotrone-state-lease-worker-storage.js";

export function runWithAurotroneStateLeaseWorker<T>(
  lease: AurotroneStateWorkerLeaseContext,
  context: AurotroneStateWorkerContext,
  operation: (scope: DomainScope, identity: AurotroneStateLeaseIdentity) => Promise<T>,
  authority?: AurotroneStateLeaseWorkerAuthority,
): Promise<T> {
  return withAurotroneStateLeaseWorkerAdmission(
    lease,
    context.admission.databasePath,
    async (admission) => {
      const { runAurotroneStateWorkerOperation } = await loadAurotroneStateLeaseWorkerStore();
      return runAurotroneStateWorkerOperation(
        context,
        (scope) => operation(scope, admission.identity),
        {
          assertCurrent: admission.assertCurrent,
          createAdmission: admission.createAdmission,
          signal: authority?.signal,
        },
      );
    },
    authority,
  );
}

export function runWithAurotroneStateLeasesWorker<T>(
  leases: readonly AurotroneStateWorkerLeaseContext[],
  context: AurotroneStateWorkerContext,
  operation: (scope: DomainScope, identities: readonly AurotroneStateLeaseIdentity[]) => Promise<T>,
  authority?: AurotroneStateLeaseWorkerAuthority,
): Promise<T> {
  return withAurotroneStateLeasesWorkerAdmission(
    leases,
    context,
    async (admission) => {
      const { runAurotroneStateWorkerOperation } = await loadAurotroneStateLeaseWorkerStore();
      admission.assertCurrent();
      return runAurotroneStateWorkerOperation(
        context,
        (scope) => operation(scope, admission.identities),
        {
          assertCurrent: admission.assertCurrent,
          createAdmission: admission.createAdmission,
          signal: authority?.signal,
        },
      );
    },
    authority,
  );
}
