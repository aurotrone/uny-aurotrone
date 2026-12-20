import path from "node:path";
import { resolveAgentSessionDirs } from "../agents/session-dirs.js";
import { listUnreferencedJsonlFiles } from "../commands/doctor-session-sqlite-discovery.js";
import { isEmptyLegacySessionIndex } from "../config/sessions/legacy-store-inspection.js";
import { resolveConfiguredSessionStoreTargets } from "../config/sessions/targets.js";
import type { AurotroneConfig } from "../config/types.aurotrone.js";
import { detectManagedWorktreeStateMigration } from "../infra/state-migrations.doctor-discovery.js";
import { listExistingRetiredStateFiles } from "../infra/state-migrations.retired-files.js";
import { AUROTRONE_STATE_SCHEMA_VERSION } from "./aurotrone-state-db-contract.js";
import { hasLegacyStateSources, type StateUpgradeInventory } from "./state-upgrade-databases.js";

export async function hasStartupLegacyStateSources(
  stateDir: string,
  config: AurotroneConfig,
  env: NodeJS.ProcessEnv,
  inventory: StateUpgradeInventory,
): Promise<boolean> {
  if (await hasLegacyStateSources(stateDir, config, env, inventory)) {
    return true;
  }
  if (
    !inventory.targets.some(
      (target) => target.kind === "state" && target.version === AUROTRONE_STATE_SCHEMA_VERSION,
    )
  ) {
    return false;
  }
  const worktrees = await detectManagedWorktreeStateMigration({
    stateDir,
    env,
    doctorOnlyStateMigrations: true,
    artifactPreservingReadOnly: true,
  });
  return worktrees.hasLegacy || worktrees.pathRewrites.length > 0;
}

export async function hasStartupSessionImportSources(
  stateDir: string,
  config: AurotroneConfig,
  env: NodeJS.ProcessEnv,
): Promise<boolean> {
  const sessionStores = [
    ...resolveConfiguredSessionStoreTargets(config, env).map((target) => target.storePath),
    ...(await resolveAgentSessionDirs(stateDir)).map((dir) => path.join(dir, "sessions.json")),
  ];
  return sessionStores.some(
    (storePath) =>
      (listExistingRetiredStateFiles([storePath]).length > 0 &&
        !isEmptyLegacySessionIndex(storePath)) ||
      listUnreferencedJsonlFiles(storePath, []).length > 0,
  );
}
