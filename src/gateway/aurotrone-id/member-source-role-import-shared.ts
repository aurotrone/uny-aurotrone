import { createCronStandingGrantAdmission } from "../../cron/service/config-mutation.js";
import { runCronRuntimeMutation } from "../../cron/service/runtime-mutation.js";
import { noteCronJobsStoreCommit, publishCronJobsStoreMutation } from "../../cron/store.js";
import { captureAurotroneStateWorkerContext } from "../../state/aurotrone-state-worker-context.js";
import { migrateWorkerEnvironmentMemberSources } from "../worker-environments/store.js";
import type { LegacyAurotroneIdMemberRoleImport } from "./member-source-role-import.js";

export async function migrateSharedAurotroneIdMemberSources(
  input: LegacyAurotroneIdMemberRoleImport,
  assertCurrent: () => void,
): Promise<void> {
  const captured = structuredClone(input);
  const context = captureAurotroneStateWorkerContext();
  const check = () => {
    context.admission.assertCurrent();
    assertCurrent();
  };
  check();
  const createAdmission = createCronStandingGrantAdmission(context, check);
  await runCronRuntimeMutation({
    context,
    type: "cron.importLegacyMemberSources",
    input: captured,
    snapshot: {},
    assertCurrent: check,
    createAdmission,
    publish: ({ storeKeys }) => storeKeys.forEach((key) => publishCronJobsStoreMutation(key)),
    onSettled: (outcome) => {
      if (outcome === "unknown") {
        noteCronJobsStoreCommit();
      }
    },
  });
  await migrateWorkerEnvironmentMemberSources(context, captured, check);
  check();
}
