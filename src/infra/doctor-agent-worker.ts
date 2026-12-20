import {
  captureAurotroneDatabaseMaintenanceResource,
  getAurotroneDatabaseMaintenanceScope,
} from "../state/aurotrone-state-db-async-lifecycle.js";
import { resolveAurotroneStateSqlitePath } from "../state/aurotrone-state-db.paths.js";

export async function runDoctorAgentWorker(
  env: NodeJS.ProcessEnv,
  agentId: string,
  operation: (assertCurrent: () => void) => Promise<void>,
  assertRepair?: () => void,
) {
  const scope = getAurotroneDatabaseMaintenanceScope();
  const pathname = resolveAurotroneStateSqlitePath(env);
  const assertCurrent = () => {
    assertRepair?.();
    scope?.assertAdmission();
    scope?.assertDatabaseAccess(pathname);
  };
  assertCurrent();
  if (!scope) {
    return operation(assertCurrent);
  }
  const resource = { agentId, pathname };
  scope.own(resource, "agent-resources", () => {});
  const owner = captureAurotroneDatabaseMaintenanceResource(resource, scope);
  await owner.runWorker(() =>
    operation(() => {
      owner.assertCurrent();
      assertCurrent();
    }),
  );
}
