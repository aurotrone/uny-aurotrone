import { resetPluginStateStoreForTests } from "aurotrone/plugin-sdk/plugin-state-test-runtime";
import { closeAurotroneStateDatabaseAsync } from "aurotrone/plugin-sdk/sqlite-runtime-testing";
import { useAutoCleanupTempDirTracker } from "aurotrone/plugin-sdk/test-env";
import { afterAll } from "vitest";

export function useMSTeamsStateTempDirs() {
  return useAutoCleanupTempDirTracker((cleanup) =>
    afterAll(async () => {
      await closeAurotroneStateDatabaseAsync();
      resetPluginStateStoreForTests();
      cleanup();
    }),
  );
}
