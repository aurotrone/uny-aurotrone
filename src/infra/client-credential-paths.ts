import path from "node:path";
import { resolveStateDir } from "../config/state-dir.js";
import {
  resolveDatabasePath,
  resolveAurotroneStateDirForDatabasePath,
  resolveAurotroneStateSqlitePath,
} from "../state/aurotrone-state-db.paths.js";

export function resolveClientCredentialStorePath(env: NodeJS.ProcessEnv): string {
  return path.join(resolveStateDir(env), "client", "credentials.sqlite");
}

export function resolveLegacyClientCredentialSources(stateDir: string) {
  return (
    [
      ["primary", "device"],
      ["node", "node-device"],
      ["shareExtension", "share-device"],
    ] as const
  ).flatMap(([profile, basename]) => {
    return (["identity", "auth"] as const).map((kind) => {
      const sourcePath = path.join(
        stateDir,
        "identity",
        `${basename}${kind === "auth" ? "-auth" : ""}.json`,
      );
      return {
        profile,
        kind,
        sourcePath,
        claimPath: `${sourcePath}.doctor-importing`,
        nativeClaimPath: `${sourcePath}.native-importing`,
      };
    });
  });
}

export function resolveStateClientCredentialEnvironment(options: {
  path: string;
  env: NodeJS.ProcessEnv;
}): NodeJS.ProcessEnv | undefined {
  const pathname = resolveDatabasePath({ path: options.path });
  const env = {
    ...options.env,
    AUROTRONE_STATE_DIR: resolveAurotroneStateDirForDatabasePath(pathname),
  };
  return pathname === resolveAurotroneStateSqlitePath(env) ? env : undefined;
}
