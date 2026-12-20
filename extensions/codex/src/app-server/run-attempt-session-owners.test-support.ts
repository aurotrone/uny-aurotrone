import { resetPluginStateStoreForTests } from "aurotrone/plugin-sdk/plugin-state-test-runtime";
import {
  deleteSessionEntry,
  resolveStorePath,
  patchSessionEntry,
} from "aurotrone/plugin-sdk/session-store-runtime";
import {
  closeAurotroneAgentDatabasesAsync,
  closeAurotroneAgentDatabasesForTest,
  closeAurotroneStateDatabaseAsync,
  withSessionHistoryBudgetSweepsForTest,
} from "aurotrone/plugin-sdk/sqlite-runtime-testing";

const seededSessionOwnersForTest: Array<Parameters<typeof deleteSessionEntry>[0]> = [];

export async function seedRunSessionOwnerForTest(
  sessionId: string,
  sessionKey: string,
  options: { lifecycleRevision?: string } = {},
) {
  const scope = {
    agentId: "main",
    sessionKey,
    storePath: resolveStorePath(undefined, { agentId: "main" }),
    env: { ...process.env },
  };
  await withSessionHistoryBudgetSweepsForTest(async () => {
    const entry = { sessionId, updatedAt: Date.now(), ...options };
    await patchSessionEntry({
      ...scope,
      fallbackEntry: entry,
      replaceEntry: true,
      skipMaintenance: true,
      update: () => entry,
    });
    seededSessionOwnersForTest.push({ ...scope, expectedSessionId: sessionId });
  });
}

export async function cleanupRunSessionOwnersForTest({
  closeDatabases = false,
}: { closeDatabases?: boolean } = {}): Promise<void> {
  await withSessionHistoryBudgetSweepsForTest(async () => {
    for (const owner of seededSessionOwnersForTest) {
      await deleteSessionEntry(owner);
    }
  });
  if (closeDatabases) {
    await closeRunSessionOwnerDatabasesForTest();
  } else {
    resetPluginStateStoreForTests({ closeDatabase: false });
  }
  seededSessionOwnersForTest.length = 0;
}

export async function closeRunSessionOwnerDatabasesForTest(): Promise<void> {
  await closeAurotroneAgentDatabasesAsync();
  closeAurotroneAgentDatabasesForTest();
  await closeAurotroneStateDatabaseAsync();
  resetPluginStateStoreForTests();
}
