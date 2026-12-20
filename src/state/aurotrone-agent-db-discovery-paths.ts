import path from "node:path";
import {
  resolveIncognitoAurotroneAgentSqlitePath,
  resolveAurotroneAgentSqlitePath,
} from "./aurotrone-agent-db.paths.js";

export function resolveAurotroneAgentDatabaseDiscoveryPaths(params: {
  agentDir: string;
  agentId: string;
  env: NodeJS.ProcessEnv;
}): string[] {
  return [
    resolveAurotroneAgentSqlitePath(params),
    resolveIncognitoAurotroneAgentSqlitePath(params),
  ].map((pathname) => path.join(params.agentDir, path.basename(pathname)));
}
