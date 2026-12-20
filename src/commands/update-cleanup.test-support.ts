import fs from "node:fs";
import path from "node:path";
import { vi } from "vitest";
import { closeAurotroneStateDatabaseAsync } from "../state/aurotrone-state-db.js";
import { cleanupSessionStateForTest } from "../test-utils/session-state-cleanup.js";

export function prepareUpdateCleanupTestState(homePath: string) {
  const home = fs.realpathSync(homePath);
  const stateDir = path.join(home, "state");
  fs.mkdirSync(stateDir);
  for (const [key, value] of Object.entries({
    HOME: home,
    AUROTRONE_HOME: "",
    AUROTRONE_PROFILE: "",
    AUROTRONE_STATE_DIR: stateDir,
    AUROTRONE_CONFIG_PATH: path.join(stateDir, "aurotrone.json"),
  })) {
    vi.stubEnv(key, value);
  }
  fs.writeFileSync(process.env.AUROTRONE_CONFIG_PATH!, "{}\n");
  return { stateDir, env: { ...process.env } };
}

export async function cleanupUpdateCleanupTestState() {
  await cleanupSessionStateForTest();
  await closeAurotroneStateDatabaseAsync();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
}
