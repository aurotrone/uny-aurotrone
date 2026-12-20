import { vi } from "vitest";
import { closeAurotroneStateDatabaseForTest } from "../../state/aurotrone-state-db.js";

export function cleanupUpdateCommandTest() {
  closeAurotroneStateDatabaseForTest();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
}
