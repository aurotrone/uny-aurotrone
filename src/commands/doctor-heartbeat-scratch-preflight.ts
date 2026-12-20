import { inheritLegacyDefaultAgentId } from "../config/legacy.default-agent-owner.js";
import type { AurotroneConfig } from "../config/types.aurotrone.js";
import { readDefaultProactiveJobReceiptInDatabase } from "../cron/proactive-job-receipt.kernel.js";
import {
  resolveCronJobsStorePathFromConfig,
  resolveCronStoreKeyInDatabase,
} from "../cron/store/paths.js";
import { loadCronRows } from "../cron/store/row-codec.js";
import { withExistingAurotroneStateDatabaseArtifactPreservingReadOnlyAsync } from "../state/aurotrone-state-db-readonly.js";
import { decodeDoctorHeartbeatJobRows } from "./doctor-heartbeat-jobs.js";
import {
  planDoctorHeartbeatMonitors,
  resolveDoctorHeartbeatReceiptJob,
  selectDoctorHeartbeatMonitor,
} from "./doctor-heartbeat-monitors.js";
import { collectHeartbeatScratchMigrationFindings } from "./doctor-heartbeat-scratch-migration.js";
import { collectHeartbeatTaskMigrationFindings } from "./doctor-heartbeat-task-migration.js";

export async function assertHeartbeatScratchMigrationUnambiguous(
  sourceConfig: AurotroneConfig,
  env: NodeJS.ProcessEnv,
): Promise<void> {
  const cfg = inheritLegacyDefaultAgentId(sourceConfig, structuredClone(sourceConfig));
  const findings = (
    await Promise.all([
      collectHeartbeatScratchMigrationFindings(cfg, env),
      collectHeartbeatTaskMigrationFindings(cfg, env),
    ])
  ).flat();
  if (findings.length === 0) {
    return;
  }
  const blocked = findings.find((finding) => finding.severity === "error");
  if (blocked) {
    throw new Error(blocked.message);
  }
  if (findings.some((finding) => finding.requirement === "heartbeat-migration-deferred")) {
    return;
  }
  const storePath = resolveCronJobsStorePathFromConfig(cfg, env);
  await withExistingAurotroneStateDatabaseArtifactPreservingReadOnlyAsync(
    ({ db }) => {
      const storeKey = resolveCronStoreKeyInDatabase(db, storePath, env);
      const jobs = decodeDoctorHeartbeatJobRows(loadCronRows(db, storeKey));
      const { agentIds, receipts } = planDoctorHeartbeatMonitors(
        cfg,
        jobs,
        (agentId) => readDefaultProactiveJobReceiptInDatabase(db, storeKey, agentId),
        findings.flatMap((finding) => (finding.target ? [finding.target] : [])),
      );
      for (const agentId of agentIds) {
        const receipt = receipts.get(agentId);
        const previous = selectDoctorHeartbeatMonitor(jobs, agentId);
        if (receipt) {
          resolveDoctorHeartbeatReceiptJob(cfg, jobs, agentId, receipt, previous);
        }
      }
    },
    { env },
  );
}
