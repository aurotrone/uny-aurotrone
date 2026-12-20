import type { AurotroneStateDatabaseOptions } from "../state/aurotrone-state-db-contract.js";
import type { AurotroneStateWorkerLeaseContext } from "../state/aurotrone-state-lease-context.js";
import type { AurotroneStateWorkerContext } from "../state/aurotrone-state-worker-context.types.js";

export type TemplateMutationStateOptions = AurotroneStateDatabaseOptions & {
  stateMode?: "worker";
  assertCurrent?: () => void;
  prepareEffect?: () => Promise<void>;
  leaseSet?: {
    context: AurotroneStateWorkerContext;
    leases: readonly AurotroneStateWorkerLeaseContext[];
  };
};
