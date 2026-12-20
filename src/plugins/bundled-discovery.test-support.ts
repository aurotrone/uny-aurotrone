import fs from "node:fs/promises";
import { closeAurotroneStateDatabaseByPathAsync } from "../state/aurotrone-state-db-cache.js";
import { resolveAurotroneStateSqlitePath } from "../state/aurotrone-state-db.paths.js";

export async function removeBundledDiscoveryStateRoot(stateDir: string): Promise<void> {
  await closeAurotroneStateDatabaseByPathAsync(
    resolveAurotroneStateSqlitePath({ AUROTRONE_STATE_DIR: stateDir } as NodeJS.ProcessEnv),
  );
  await fs.rm(stateDir, { recursive: true, force: true });
}
