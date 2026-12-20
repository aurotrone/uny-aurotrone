import fs from "node:fs/promises";
import path from "node:path";
import {
  ensureMemoryEntryOriginsSchema,
  recordMemoryEntryOriginsInDatabase,
} from "aurotrone/plugin-sdk/memory-core-host-engine-storage";
import type { OpenKeyedStoreOptions } from "aurotrone/plugin-sdk/plugin-state-runtime";
import {
  createPluginStateKeyedStoreForTests,
  resetPluginStateStoreForTests,
} from "aurotrone/plugin-sdk/plugin-state-test-runtime";
import {
  openAurotroneAgentDatabase,
  withAurotroneAgentDatabaseWrite,
} from "aurotrone/plugin-sdk/sqlite-runtime";
import {
  requireNativeSqliteDatabase,
  closeAurotroneAgentDatabasesForTest,
  closeAurotroneStateDatabaseAsync,
} from "aurotrone/plugin-sdk/sqlite-runtime-testing";
import { runSqliteImmediateTransactionSync } from "aurotrone/plugin-sdk/sqlite-worker-runtime";
import { resolvePreferredAurotroneTmpDir } from "aurotrone/plugin-sdk/temp-path";
import { afterAll, beforeAll } from "vitest";
import { configureMemoryCoreState } from "./memory-core-state.js";
import {
  ensureMemorySessionTombstones,
  recordMemorySessionTombstonesInDatabase,
} from "./memory-session-tombstones.js";

const MEMORY_CORE_PLUGIN_ID = "memory-core";

export function readMemoryForgetTombstonesForTest(params: { agentId: string }) {
  const { db } = openAurotroneAgentDatabase(params);
  return db
    .prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = ?")
    .get("memory_session_tombstones")
    ? db
        .prepare(`SELECT session_id AS sessionId, agent_id AS agentId, reason,
        created_at AS createdAt FROM memory_session_tombstones
        WHERE agent_id = ? ORDER BY session_id`)
        .all(params.agentId)
    : [];
}

export async function seedMemoryEntryOriginsForTest(
  params: Parameters<typeof recordMemoryEntryOriginsInDatabase>[1],
) {
  return await withAurotroneAgentDatabaseWrite({ agentId: params.agentId }, ({ db }) => {
    const native = requireNativeSqliteDatabase(db);
    ensureMemoryEntryOriginsSchema(native);
    return runSqliteImmediateTransactionSync(native, () =>
      recordMemoryEntryOriginsInDatabase(native, params),
    );
  });
}

export function seedMemoryForgetTombstones(
  params: Parameters<typeof recordMemorySessionTombstonesInDatabase>[1],
): number {
  const db = requireNativeSqliteDatabase(openAurotroneAgentDatabase({ agentId: params.agentId }).db);
  ensureMemorySessionTombstones(db);
  return recordMemorySessionTombstonesInDatabase(db, params);
}

export async function configureMemoryCoreStateForTests(
  env: NodeJS.ProcessEnv = process.env,
): Promise<void> {
  const testEnv = { ...env };
  configureMemoryCoreState(<T>(options: OpenKeyedStoreOptions) =>
    createPluginStateKeyedStoreForTests<T>(MEMORY_CORE_PLUGIN_ID, { ...options, env: testEnv }),
  );
}

export function resetMemoryCoreStateForTests(): void {
  configureMemoryCoreState((_options: OpenKeyedStoreOptions) => {
    throw new Error("memory-core SQLite state store is not configured");
  });
}

export function createMemoryCoreTestHarness() {
  let fixtureRoot = "";

  beforeAll(async () => {
    await configureMemoryCoreStateForTests();
    fixtureRoot = await fs.mkdtemp(
      path.join(resolvePreferredAurotroneTmpDir(), "memory-core-test-fixtures-"),
    );
  });

  afterAll(async () => {
    if (!fixtureRoot) {
      return;
    }
    closeAurotroneAgentDatabasesForTest();
    await closeAurotroneStateDatabaseAsync();
    resetPluginStateStoreForTests();
    await fs.rm(fixtureRoot, { recursive: true, force: true });
    resetMemoryCoreStateForTests();
  });

  return {
    createTempWorkspace: (prefix: string) => fs.mkdtemp(path.join(fixtureRoot, prefix)),
  };
}
