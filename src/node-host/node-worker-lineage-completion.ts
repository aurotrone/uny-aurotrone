import { executeSqliteQuerySync, getNodeSqliteKysely } from "../infra/kysely-sync.js";
import { runExistingAurotroneStateWriteTransaction } from "../state/aurotrone-state-db-existing-write.js";
import type { DB as AurotroneStateDatabase } from "../state/aurotrone-state-db.generated.js";
import { getAurotroneStateFeatureSchemaSql } from "../state/aurotrone-state-feature-schema.js";
import type { NodeWorkerCleanupBinding } from "./node-worker-launch-receipt.js";
import { readNodeWorkerLaunchReceipt } from "./node-worker-launch-store.kernel.js";
import {
  inspectNodeWorkerProcessIdentity,
  requireNodeWorkerProcessIdentity,
} from "./node-worker-process-identity.js";

const COMPLETION_SCHEMA = ["node_worker_launches", "node_worker_launch_cleanup"]
  .map((table) => getAurotroneStateFeatureSchemaSql(table))
  .join("\n");

export function recordNodeWorkerLineageSettled(binding: NodeWorkerCleanupBinding): boolean {
  return recordCompletion(binding, "lineage");
}

export function recordNodeWorkerDescendantsReaped(binding: NodeWorkerCleanupBinding): boolean {
  return recordCompletion(binding, "descendants");
}

function recordCompletion(
  binding: NodeWorkerCleanupBinding,
  completion: "lineage" | "descendants",
): boolean {
  const worker = requireNodeWorkerProcessIdentity(process.pid);
  return runExistingAurotroneStateWriteTransaction(
    ({ db }) => {
      const current = readNodeWorkerLaunchReceipt(db, binding.launchId);
      if (
        !current ||
        current.state !== "running" ||
        current.planHash !== binding.planHash ||
        current.workerCleanupMode !==
          (completion === "descendants" ? "linux-subreaper" : "owned-anchor") ||
        current.container ||
        current.supervisor.pid !== binding.supervisor.pid ||
        current.supervisor.startTime !== binding.supervisor.startTime ||
        current.worker?.pid !== worker.pid ||
        current.worker.startTime !== worker.startTime ||
        inspectNodeWorkerProcessIdentity(worker) !== "live"
      ) {
        return false;
      }
      const query =
        getNodeSqliteKysely<
          Pick<
            AurotroneStateDatabase,
            "node_worker_launch_cleanup" | "node_worker_launch_process_scopes"
          >
        >(db);
      const result =
        completion === "descendants"
          ? executeSqliteQuerySync(
              db,
              query
                .updateTable("node_worker_launch_process_scopes")
                .set({ descendants_reaped: 1 })
                .where("launch_id", "=", binding.launchId)
                .where("scope_kind", "=", "linux-subreaper"),
            )
          : executeSqliteQuerySync(
              db,
              query
                .updateTable("node_worker_launch_cleanup")
                .set({ lineage_settled: 1 })
                .where("launch_id", "=", binding.launchId)
                .where("cleanup_mode", "=", "owned-anchor"),
            );
      return result.numAffectedRows === 1n;
    },
    {
      path: binding.databasePath,
      env: {
        ...process.env,
        AUROTRONE_SUPERVISOR_MODE: binding.externallySupervised ? "external" : undefined,
      },
    },
    {
      schemaSql:
        COMPLETION_SCHEMA +
        (completion === "descendants"
          ? "\n" + getAurotroneStateFeatureSchemaSql("node_worker_launch_process_scopes")
          : ""),
      operationLabel: "node-worker-launch." + completion + "-settled",
    },
  );
}
