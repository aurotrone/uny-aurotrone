import { afterEach } from "vitest";
import { createTempDirTracker } from "../../test/helpers/temp-dir.js";
import {
  closeAurotroneAgentDatabasesAsync,
  closeAurotroneAgentDatabasesForTest,
} from "./aurotrone-agent-db-lifecycle.js";
import {
  closeAurotroneStateDatabaseAsync,
  closeAurotroneStateDatabaseForTest,
} from "./aurotrone-state-db.js";

export function useAgentDatabaseDirectories(beforeClose: () => void | Promise<void> = () => {}) {
  const directories = createTempDirTracker();
  afterEach(async () => {
    await beforeClose();
    await closeAurotroneAgentDatabasesAsync();
    closeAurotroneAgentDatabasesForTest();
    await closeAurotroneStateDatabaseAsync();
    closeAurotroneStateDatabaseForTest();
    directories.cleanup();
  });
  return directories;
}
