import path from "node:path";
import { afterAll, afterEach, beforeAll, vi } from "vitest";
import { useAutoCleanupTempDirTracker } from "../../../test/helpers/temp-dir.js";
import {
  closeAurotroneStateDatabaseAsync,
  openAurotroneStateDatabase,
} from "../../state/aurotrone-state-db.js";
import { acquireTestPortBlock, type TestPortClaim } from "../../test-utils/port-claims.js";
import { writeFixtureJsonSync } from "../cli-fixtures.test-support.js";

export function useUpdateStatusStateFixture({
  prefix,
  isolateXdgCacheHome,
}: {
  prefix: string;
  isolateXdgCacheHome?: boolean;
}) {
  const tempDirs = useAutoCleanupTempDirTracker(afterEach);
  let gatewayPort: TestPortClaim;
  beforeAll(async () => {
    gatewayPort = await acquireTestPortBlock({ offsets: [0] });
  });
  afterAll(async () => {
    await gatewayPort?.release();
  });
  afterEach(async () => {
    await closeAurotroneStateDatabaseAsync();
    vi.clearAllMocks();
    vi.unstubAllEnvs();
  });

  return async () => {
    const stateDir = tempDirs.make(prefix);
    const configPath = path.join(stateDir, "aurotrone.json");
    vi.stubEnv("AUROTRONE_STATE_DIR", stateDir);
    vi.stubEnv("AUROTRONE_CONFIG_PATH", configPath);
    if (isolateXdgCacheHome) {
      vi.stubEnv("XDG_CACHE_HOME", path.join(stateDir, "cache"));
    }
    writeFixtureJsonSync(configPath, {
      gateway: { mode: "local", auth: { mode: "none" }, port: gatewayPort.port },
      plugins: { enabled: false },
    });
    const databasePath = openAurotroneStateDatabase().path;
    await closeAurotroneStateDatabaseAsync();
    return databasePath;
  };
}
