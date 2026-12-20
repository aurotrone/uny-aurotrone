import { vi } from "vitest";
import { closeAurotroneAgentDatabasesForTest } from "../state/aurotrone-agent-db.js";
import {
  closeAurotroneStateDatabaseAsync,
  closeAurotroneStateDatabaseForTest,
} from "../state/aurotrone-state-db.js";
import { tempDirs } from "./setup-inference-activate.test-support.js";

export async function resetSetupInferenceState() {
  closeAurotroneAgentDatabasesForTest();
  await closeAurotroneStateDatabaseAsync();
  closeAurotroneStateDatabaseForTest();
  tempDirs.cleanup();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
}
