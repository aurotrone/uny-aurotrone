import fs from "node:fs/promises";
import path from "node:path";
import type { AurotroneStateDatabaseOptions } from "../state/aurotrone-state-db-contract.js";
import {
  executeExistingAurotroneStateRead,
  withArtifactPreservingStateReads,
} from "../state/aurotrone-state-db-readonly.js";
import { resolveAurotroneStateSqlitePath } from "../state/aurotrone-state-db.paths.js";
import { pathEntryExists } from "./path-existence.js";
import type { UpdateRecoveryAdmissionOptions } from "./update-run-recovery.js";

export async function assertUpdateRecoveryAdmission(
  options: UpdateRecoveryAdmissionOptions = {},
): Promise<void> {
  options.pluginCohort?.fence.assertCurrent();
  const databasePath = path.resolve(
    options.path ?? resolveAurotroneStateSqlitePath(options.env ?? process.env),
  );
  await assertUpdateRecoveryDirectoryAdmission(databasePath);
  options.pluginCohort?.fence.assertCurrent();
}

export async function readUpdateRecoveryAdmissionFactsAsync(options: AurotroneStateDatabaseOptions) {
  const reply = await withArtifactPreservingStateReads(() =>
    executeExistingAurotroneStateRead(
      options,
      { type: "updateRuns.recoveryAdmission" },
      { current: true },
    ),
  );
  return reply?.facts;
}

export class InterruptedStateRestoreError extends Error {
  override name = "InterruptedStateRestoreError";
}

export async function assertUpdateRecoveryDirectoryAdmission(
  databasePath: string,
): Promise<boolean> {
  const parent = path.dirname(databasePath);
  if (!(await pathEntryExists(parent))) {
    return false;
  }
  const family = (await fs.readdir(parent)).find((name) => name.startsWith(".aurotrone-restore-"));
  if (family) {
    throw new InterruptedStateRestoreError(
      `Interrupted shared-database publication left ${path.join(parent, family)}, which may hold the only copy of the original state database; update commands stay read-only. Keep that directory and see https://docs.aurotrone.ai/cli/update/repair-and-recovery#interrupted-state-restore.`,
    );
  }
  return true;
}
