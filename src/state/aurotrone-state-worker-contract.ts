import type { SandboxRegistryCleanupOperations } from "../agents/sandbox/registry.kernel.js";
import type { reserveWorktreeCapacityInWorker } from "../agents/worktrees/capacity.worker.js";
import type { recoverPendingWorktreesInWorker } from "../agents/worktrees/registry-run-end.worker.js";
import type { WorktreeTemplateWorkerOperations } from "../agents/worktrees/template-registry.worker.js";
import type { CronStateWorkerOperations } from "../cron/store/worker-contract.js";
import type { RestartLifecycleWorkerOperations } from "../infra/restart-lifecycle.worker.js";
import type {
  SqliteWalPeriodicRequest,
  SqliteWalPeriodicResult,
} from "../infra/sqlite-wal-write-admission.js";
import type { SqliteWorkerPreparedBackend } from "../infra/sqlite-worker-contract.js";
import type { SqliteWorkerAdmissionFactory } from "../infra/sqlite-worker-operation-admission.js";
import type { UpdateRunWorkerOperations } from "../infra/update-run-mutation.types.js";
import type { PluginStateWriteOperations } from "../plugin-state/plugin-state-worker-contract.js";
import type { CaptureWorkerOperations } from "../proxy-capture/store.worker-contract.js";
import type { SkillUploadWorkerOperations } from "../skills/lifecycle/upload-store.worker-contract.js";
import type { TemplateAddStateWorkerOperations } from "../templates/add-state-worker-contract.js";
import type { GitHubPublicationSourceOperations } from "./github-publication-source-contract.js";
import type { releaseExitedAurotroneAgentDatabaseLeaseInDatabase } from "./aurotrone-agent-db-lease-rows.js";
import type { AurotroneAgentDatabaseWorkerLeaseReceipt } from "./aurotrone-agent-db-lease.js";
import type { AurotroneStateLeaseLifecycleOperations } from "./aurotrone-state-lease-context.js";
import type { StateSchemaPublicationBlocker } from "./aurotrone-state-schema-publication.js";
import type { RegisteredStateWorkerOperations } from "./aurotrone-state-worker-registry.js";

export type AurotroneStateWorkerOperations = Omit<
  RegisteredStateWorkerOperations,
  "sandboxRegistry.finishRemoval"
> &
  GitHubPublicationSourceOperations &
  RestartLifecycleWorkerOperations &
  WorktreeTemplateWorkerOperations &
  TemplateAddStateWorkerOperations &
  UpdateRunWorkerOperations &
  CaptureWorkerOperations &
  PluginStateWriteOperations &
  CronStateWorkerOperations &
  AurotroneStateLeaseLifecycleOperations & {
    "worktrees.reserveCapacity": {
      input: Parameters<typeof reserveWorktreeCapacityInWorker>[0];
      output: ReturnType<typeof reserveWorktreeCapacityInWorker>;
    };
    "worktrees.recoverPending": {
      input: Parameters<typeof recoverPendingWorktreesInWorker>[0];
      output: ReturnType<typeof recoverPendingWorktreesInWorker>;
    };
    "database.walMaintenance": { input: SqliteWalPeriodicRequest; output: SqliteWalPeriodicResult };
    "database.publishSchema": {
      input: undefined;
      output: StateSchemaPublicationBlocker | undefined;
    };
  };

export type AurotroneStateWorkerCleanupOperations = Pick<
  AurotroneStateLeaseLifecycleOperations,
  "stateLease.release"
> &
  Pick<SkillUploadWorkerOperations, "skillUploads.release"> &
  SandboxRegistryCleanupOperations & {
    "agentDatabases.releaseExitedLease": {
      input: AurotroneAgentDatabaseWorkerLeaseReceipt & {
        outcome: Parameters<typeof releaseExitedAurotroneAgentDatabaseLeaseInDatabase>[2];
      };
      output: void;
    };
  };

export type AurotroneStateWorkerBackend = SqliteWorkerPreparedBackend<
  AurotroneStateWorkerOperations & AurotroneStateWorkerCleanupOperations
>;

export type AurotroneStateWorkerOperationOptions = {
  existingOnly?: boolean;
  signal?: AbortSignal;
  assertCurrent?: (commandType?: PropertyKey) => void;
  createAdmission?: SqliteWorkerAdmissionFactory;
};
