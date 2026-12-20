import fs from "node:fs/promises";
import path from "node:path";
import { memorySessionActorOwners } from "../config/sessions/session-actor-memory-owner.js";
import { isPathInside } from "../infra/path-guards.js";
import {
  closeAurotroneAgentDatabasesAsync,
  closeAurotroneAgentDatabasesForTest,
} from "../state/aurotrone-agent-db.js";
import { drainAurotroneAgentWriteQueuesForTest } from "../state/aurotrone-agent-write-admission.test-support.js";
import { closeAurotroneStateDatabaseByPathAsync } from "../state/aurotrone-state-db.js";
import { resolveAurotroneStateSqlitePath } from "../state/aurotrone-state-db.paths.js";

export async function closeGatewayTestHomeDatabases(home: string): Promise<void> {
  await drainAurotroneAgentWriteQueuesForTest();
  for (const owner of memorySessionActorOwners.list()) {
    if (isPathInside(home, owner.path)) {
      memorySessionActorOwners.closeDatabase(owner);
    }
  }
  await closeAurotroneAgentDatabasesAsync(home);
  closeAurotroneAgentDatabasesForTest(home);
  await closeAurotroneStateDatabaseByPathAsync(
    resolveAurotroneStateSqlitePath({ AUROTRONE_STATE_DIR: path.join(home, ".aurotrone") }),
  );
}

export async function recreateGatewayTestStateDir(home: string, stateDir: string): Promise<void> {
  await closeGatewayTestHomeDatabases(home);
  await fs.rm(stateDir, { recursive: true, force: true, maxRetries: 20, retryDelay: 25 });
  await fs.mkdir(stateDir, { recursive: true, mode: 0o700 });
}
