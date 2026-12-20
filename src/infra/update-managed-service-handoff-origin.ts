import { resolveConfigPath, resolveStateDir } from "../config/paths.js";
import { resolveAurotroneStateSqlitePath } from "../state/aurotrone-state-db.paths.js";
import { resolvePathViaExistingAncestorSync } from "./boundary-path.js";
import type { ForegroundUpdateOrigin } from "./update-restart-sentinel-payload.js";

export function hasForegroundUpdatePaths(
  origin: ForegroundUpdateOrigin,
  env: NodeJS.ProcessEnv,
): boolean {
  return (
    resolvePathViaExistingAncestorSync(resolveAurotroneStateSqlitePath(env)) ===
      origin.stateDatabasePath &&
    resolvePathViaExistingAncestorSync(resolveConfigPath(env, resolveStateDir(env))) ===
      origin.configPath
  );
}
