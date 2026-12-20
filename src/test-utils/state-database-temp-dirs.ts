import { afterEach, vi } from "vitest";
import { useAutoCleanupTempDirTracker } from "../../test/helpers/temp-dir.js";
import {
  closeAurotroneStateDatabaseAsync,
  closeAurotroneStateDatabaseForTest,
} from "../state/aurotrone-state-db.js";

export function useStateDatabaseTempDirs() {
  return useAutoCleanupTempDirTracker((cleanup) =>
    afterEach(async () => {
      vi.restoreAllMocks();
      await closeAurotroneStateDatabaseAsync();
      closeAurotroneStateDatabaseForTest();
      cleanup();
    }),
  );
}
