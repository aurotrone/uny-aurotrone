import { executeExistingAurotroneStateRead } from "../../state/aurotrone-state-db-readonly.js";
import { captureAurotroneStateWorkerContext } from "../../state/aurotrone-state-worker-context.js";
import { runAurotroneStateWorkerOperation } from "../../state/aurotrone-state-worker-store.js";
import type { CronQuarantinedJob, QuarantinedCronConfigJob } from "../types-shared.js";
import { prepareMutableCronStoreKey, resolveCronStoreKeyAsync } from "./paths.js";
import { prepareCronQuarantineRegistration } from "./quarantine.kernel.js";

export async function loadCronQuarantinedJobs(
  storePath: string,
  env: NodeJS.ProcessEnv = process.env,
): Promise<CronQuarantinedJob[]> {
  const context = captureAurotroneStateWorkerContext({ env });
  const storeKey = await resolveCronStoreKeyAsync(storePath, env, context);
  const reply = await executeExistingAurotroneStateRead(
    { env: context.environment, path: context.admission.databasePath },
    { type: "cron.quarantine", storeKey },
    { context, current: true },
  );
  return reply?.entries ?? [];
}

export async function saveCronQuarantinedJobs(params: {
  storePath: string;
  entries: readonly (QuarantinedCronConfigJob | CronQuarantinedJob)[];
  nowMs: number;
}): Promise<void> {
  if (params.entries.length === 0) {
    return;
  }
  const context = captureAurotroneStateWorkerContext();
  const captured = structuredClone(params);
  const storeKey = await prepareMutableCronStoreKey(captured.storePath, context);
  const input = prepareCronQuarantineRegistration({ ...captured, storePath: storeKey });
  const assertCurrent = () => {
    context.admission.assertCurrent();
    context.maintenanceScope?.assertAdmission();
  };
  await runAurotroneStateWorkerOperation(context, (scope) => {
    assertCurrent();
    return scope.execute({ type: "cron.registerQuarantine", input });
  });
  assertCurrent();
}
