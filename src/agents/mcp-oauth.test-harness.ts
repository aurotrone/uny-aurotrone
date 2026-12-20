import path from "node:path";
import { withTempHome as withBaseTempHome } from "aurotrone/plugin-sdk/test-env";
import {
  closeAurotroneStateDatabaseAsync,
  closeAurotroneStateDatabaseForTest,
} from "../state/aurotrone-state-db.js";
import { requesterMcpOAuthIdentity } from "./mcp-oauth-identity.js";

const REQUESTER_SCOPE = { messageChannel: "telegram", agentAccountId: "bot" } as const;

export function requesterIdentity(
  serverName: string,
  serverUrl: string,
  requesterSenderId: string,
) {
  return requesterMcpOAuthIdentity(serverName, serverUrl, {
    ...REQUESTER_SCOPE,
    requesterSenderId,
  });
}

export async function withTempHome<T>(
  run: (home: string) => T | Promise<T>,
  options: Parameters<typeof withBaseTempHome>[1],
): Promise<T> {
  return withBaseTempHome(async (home) => {
    const previousStateDir = process.env.AUROTRONE_STATE_DIR;
    process.env.AUROTRONE_STATE_DIR = path.join(home, ".aurotrone");
    await closeAurotroneStateDatabaseAsync();
    closeAurotroneStateDatabaseForTest();
    try {
      return await run(home);
    } finally {
      await closeAurotroneStateDatabaseAsync();
      closeAurotroneStateDatabaseForTest();
      if (previousStateDir === undefined) {
        delete process.env.AUROTRONE_STATE_DIR;
      } else {
        process.env.AUROTRONE_STATE_DIR = previousStateDir;
      }
    }
  }, options);
}

export function withMcpOAuthTempHome<T>(run: (home: string) => T | Promise<T>, prefix: string) {
  return withTempHome(run, {
    prefix,
    skipSessionCleanup: true,
    env: { AUROTRONE_CONFIG_PATH: undefined, AUROTRONE_STATE_DIR: undefined },
  });
}
