import { afterEach, beforeEach, vi } from "vitest";
import { useAutoCleanupTempDirTracker } from "../../../../test/helpers/temp-dir.js";
import { resolvePreferredAurotroneTmpDir } from "../../../infra/tmp-aurotrone-dir.js";
import {
  closeAurotroneStateDatabaseAsync,
  closeAurotroneStateDatabaseForTest,
  openAurotroneStateDatabase,
  type AurotroneStateDatabase,
} from "../../../state/aurotrone-state-db.js";
import { subagentRuns } from "../registry/subagent-registry-memory.js";
import { admitCompletionFixtureDatabase } from "./subagent-completion-admission.test-helpers.js";

export function useCompletionDatabase(prefix: string, closed?: () => void) {
  let database: AurotroneStateDatabase;
  const tempDirs = useAutoCleanupTempDirTracker(afterEach);
  beforeEach(async () => {
    vi.stubEnv("AUROTRONE_STATE_DIR", tempDirs.make(prefix, resolvePreferredAurotroneTmpDir()));
    database = openAurotroneStateDatabase();
    await admitCompletionFixtureDatabase();
  });
  afterEach(async () => {
    await closeAurotroneStateDatabaseAsync();
    closed?.();
    subagentRuns.clear();
    closeAurotroneStateDatabaseForTest();
    vi.unstubAllEnvs();
  });
  return {
    get value() {
      return database;
    },
    set value(opened: AurotroneStateDatabase) {
      database = opened;
    },
  };
}
