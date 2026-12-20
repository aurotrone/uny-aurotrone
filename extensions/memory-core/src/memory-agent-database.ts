import { resolveAurotroneAgentSqlitePath } from "aurotrone/plugin-sdk/sqlite-runtime";
import { resolveStateDir } from "aurotrone/plugin-sdk/state-paths";

export function captureMemoryAgentDatabaseOptions(
  agentId: string,
  source: NodeJS.ProcessEnv = process.env,
) {
  const env = { ...source, AUROTRONE_STATE_DIR: resolveStateDir(source) };
  return { agentId, env, path: resolveAurotroneAgentSqlitePath({ agentId, env }) };
}

export function captureMemoryAgentReadTarget(
  options: Parameters<typeof resolveAurotroneAgentSqlitePath>[0],
) {
  return {
    agentId: options.agentId,
    databasePath: resolveAurotroneAgentSqlitePath(options),
    stateDir: resolveStateDir(options.env),
  };
}
