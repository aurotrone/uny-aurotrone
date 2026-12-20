import {
  clearRuntimeConfigSnapshot,
  setRuntimeConfigSnapshot,
} from "../config/runtime-snapshot.js";
import { closeAurotroneStateDatabaseByPathAsync } from "../state/aurotrone-state-db.js";
import { resolveAurotroneStateSqlitePath } from "../state/aurotrone-state-db.paths.js";
import { withEnvAsync } from "../test-utils/env.js";

export async function withGatewayWorkerEnvironmentStartupState<T>(
  stateDir: string,
  run: () => Promise<T>,
): Promise<T> {
  const databasePath = resolveAurotroneStateSqlitePath({ AUROTRONE_STATE_DIR: stateDir });
  return await withEnvAsync({ AUROTRONE_STATE_DIR: stateDir }, async () => {
    setRuntimeConfigSnapshot({});
    let result: T;
    try {
      result = await run();
    } catch (bodyError) {
      const [cleanup] = await Promise.allSettled([
        closeAurotroneStateDatabaseByPathAsync(databasePath),
      ]);
      if (cleanup.status === "rejected") {
        throw new AggregateError(
          [bodyError, cleanup.reason],
          "Worker environment startup fixture and database cleanup failed",
          { cause: bodyError },
        );
      }
      throw bodyError;
    }
    await closeAurotroneStateDatabaseByPathAsync(databasePath);
    return result;
  }).finally(clearRuntimeConfigSnapshot);
}
