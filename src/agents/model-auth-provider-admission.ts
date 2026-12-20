import { pickConfigEnvValues } from "../config/config-env-values.js";
import { resolveStateDir, stateDirectoryEnvironmentKeys } from "../config/state-dir.js";
import type { AurotroneConfig } from "../config/types.aurotrone.js";
import { loadAuthProfileStoreForRuntimeAsync } from "./auth-profiles.js";
import {
  assertAuthProfileMigrationStateAtDatabasePath,
  hasLegacyAuthProfileCredentialSourceAsync,
} from "./auth-profiles/legacy-source-diagnostic.js";
import { resolveSharedAuthStorePath } from "./auth-profiles/path-resolve.js";
import { getScopedAuthProfileEnv } from "./auth-profiles/runtime-scope.js";
import { resolveAuthProfileDatabasePath } from "./auth-profiles/sqlite.js";
import { assertRuntimeProviderSecretOwnerAvailable } from "./model-auth-runtime-config.js";

const authStoreEnvironmentKeys = [
  ...stateDirectoryEnvironmentKeys,
  "AUROTRONE_AGENT_DIR",
  "AUROTRONE_OAUTH_DIR",
  "AUROTRONE_SUPERVISOR_MODE",
];

export async function assertProviderAuthReady(params: {
  provider: string;
  cfg?: AurotroneConfig;
  agentDir?: string;
}): Promise<void> {
  const env = pickConfigEnvValues(
    getScopedAuthProfileEnv() ?? process.env,
    authStoreEnvironmentKeys,
  );
  env.AUROTRONE_STATE_DIR = resolveStateDir(env);
  const databasePath = params.agentDir
    ? resolveAuthProfileDatabasePath(params.agentDir)
    : undefined;
  if (await hasLegacyAuthProfileCredentialSourceAsync(params.agentDir, env)) {
    await loadAuthProfileStoreForRuntimeAsync(
      params.agentDir,
      {
        migrationProvider: params.provider,
        config: params.cfg,
        readOnly: true,
        externalCli: { mode: "none" },
      },
      env,
    );
  }
  assertAuthProfileMigrationStateAtDatabasePath(
    databasePath ?? resolveSharedAuthStorePath(env),
    params.provider,
    params.cfg,
  );
  assertRuntimeProviderSecretOwnerAvailable({ cfg: params.cfg, provider: params.provider });
}
