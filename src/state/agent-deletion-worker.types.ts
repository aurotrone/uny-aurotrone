import type { SqliteWorkerAdmissionRequest } from "../infra/sqlite-worker-operation-admission.js";
import type { AgentDeletionCleanupWorkerAuthority } from "./agent-deletion-cleanup.types.js";
import type { AgentDeletionWorkerGuard } from "./agent-deletion-worker-contract.js";
import type { AurotroneStateAsyncLeaseContext } from "./aurotrone-state-lease-context.js";
import type { withAurotroneStateLeaseAsync } from "./aurotrone-state-lease.js";
import type { DomainScope } from "./aurotrone-state-worker-store.types.js";

export type AgentDeletionWorkerAuthority = AgentDeletionCleanupWorkerAuthority & {
  withStateLease<T>(
    options: Parameters<typeof withAurotroneStateLeaseAsync>[0],
    run: (
      lease: AurotroneStateAsyncLeaseContext,
      assertCurrentHost: () => void,
      assertCurrentFinal: () => void,
    ) => Promise<T>,
  ): Promise<T>;
  runWithWorker<T>(
    operation: (scope: DomainScope, guard: AgentDeletionWorkerGuard) => Promise<T>,
    options?: {
      assertCurrent?: () => void;
      onCommitted?: (facts: unknown) => void;
      onAdmission?: (request: SqliteWorkerAdmissionRequest, stateIdentityKey: string) => void;
    },
  ): Promise<T>;
};
