import { asOptionalRecord } from "@aurotrone/normalization-core/record-coerce";
import { note } from "../../../../packages/terminal-core/src/note.js";
import type { AurotroneConfig } from "../../../config/types.aurotrone.js";
import {
  resolveCronStoreSelectionAsync,
  type CronStoreSelection,
} from "../../../cron/store/paths.js";
import { withArtifactPreservingStateReads } from "../../../state/artifact-preserving-state-reads.js";
import { getAurotroneDatabaseMaintenanceScope } from "../../../state/aurotrone-state-db-async-lifecycle.js";
import { resolveAurotroneStateSqlitePath } from "../../../state/aurotrone-state-db.paths.js";
import type { DoctorOptions, DoctorPrompter } from "../../doctor-prompter.js";
import { repairCronDefaultStoreSelectionForDoctor } from "./store-repair.js";

export function readCronStoreSelectionForDoctor(
  cfg: AurotroneConfig,
  env: NodeJS.ProcessEnv = process.env,
): Promise<CronStoreSelection> {
  const store = asOptionalRecord(cfg.cron)?.store;
  return withArtifactPreservingStateReads(() =>
    resolveCronStoreSelectionAsync(typeof store === "string" ? store : undefined, env),
  );
}

export async function maybeRepairCronStoreSelection(params: {
  cfg: AurotroneConfig;
  options: DoctorOptions;
  selection?: CronStoreSelection;
  prompter: Partial<Pick<DoctorPrompter, "selectRuntimeRepair">>;
  env?: NodeJS.ProcessEnv;
}): Promise<boolean> {
  const env = params.env ?? process.env;
  const selection = params.selection ?? (await readCronStoreSelectionForDoctor(params.cfg, env));
  if (selection.status === "ready") {
    return true;
  }
  note(selection.message, "Cron partition selection");
  if (!(params.options.repair || params.options.yes) || !params.prompter.selectRuntimeRepair) {
    return false;
  }
  const choices = selection.partitions.length
    ? selection.partitions.map((partition) => ({
        value: partition.storeKey,
        label: partition.storeKey,
        hint: `${partition.jobs} jobs, ${partition.scratch} scratch rows, ${partition.receipts} receipts, ${partition.history} runs, ${partition.quarantine} quarantined, ${partition.proactiveReceipts} provisioning receipts`,
      }))
    : [{ value: selection.storePath, label: selection.storePath, hint: "Empty cron store" }];
  const storeKey = await params.prompter.selectRuntimeRepair<string | undefined>(
    {
      message: "Select the default cron partition",
      options: [...choices, { value: undefined, label: "Leave cron paused and decide later" }],
    },
    undefined,
  );
  if (storeKey === undefined) {
    return false;
  }
  const maintenance = getAurotroneDatabaseMaintenanceScope();
  if (!maintenance?.ownsSchemaMaintenance) {
    note("Selection requires offline Doctor maintenance. Run aurotrone doctor --fix again.", "Cron");
    return false;
  }
  const assertCurrent = () => maintenance.assertDatabaseAccess(resolveAurotroneStateSqlitePath(env));
  const result = await repairCronDefaultStoreSelectionForDoctor(
    { env },
    { assertCurrent, assertOwnedInTransaction: assertCurrent },
    selection,
    storeKey,
  );
  note(
    `Selected default cron partition ${JSON.stringify(storeKey)}.${result.backupPath ? ` Saved pre-repair backup: ${result.backupPath}.` : ""} Restart the Gateway to resume cron.`,
    "Doctor changes",
  );
  if (result.warnings.length > 0) {
    note(result.warnings.join("\n"), "Doctor warnings");
  }
  return true;
}
