import { isDeepStrictEqual } from "node:util";
import { isSqliteLockError } from "../../infra/sqlite-error-diagnostics.js";
import { createSqliteWorkerWriteAdmission } from "../../infra/sqlite-worker-store.js";
import { captureAurotroneStateWorkerContext } from "../../state/aurotrone-state-worker-context.js";
import { runAurotroneStateWorkerOperation } from "../../state/aurotrone-state-worker-store.js";
import { personalSignInChanges } from "./personal-store.js";
import { assertPersonalAuthProfileRuntime } from "./runtime-scope.js";
import type { AuthProfileStore } from "./types.js";
import type { PersonalAuthProfileUsageReduction } from "./usage-reduction.js";

export function preparePersonalAuthProfileUsage(store: AuthProfileStore, profileId: string) {
  assertPersonalAuthProfileRuntime();
  const context = captureAurotroneStateWorkerContext();
  const assertCurrent = () => {
    context.admission.assertCurrent();
    context.maintenanceScope?.assertAdmission();
    assertPersonalAuthProfileRuntime();
  };
  return {
    record(reduction: PersonalAuthProfileUsageReduction) {
      return runAurotroneStateWorkerOperation(
        context,
        async (scope) => {
          const result = await scope.execute({
            type: "authProfiles.personalUsage",
            input: { profileId, reduction },
          });
          if (result && isDeepStrictEqual(store.profiles[profileId], reduction.expectedProfile)) {
            store.usageStats = { ...store.usageStats, [profileId]: result.stats };
          }
          if (result?.signInChanged) {
            personalSignInChanges.publish();
          }
          return result?.stats;
        },
        {
          assertCurrent,
          createAdmission: createSqliteWorkerWriteAdmission(assertCurrent, [
            context.admission.databasePath,
          ]),
        },
      ).catch((error: unknown) => {
        if (isSqliteLockError(error)) {
          return null;
        }
        throw error;
      });
    },
  };
}
