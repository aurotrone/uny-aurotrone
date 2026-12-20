import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, expect } from "vitest";
import { useAutoCleanupTempDirTracker } from "../../../test/helpers/temp-dir.js";
import { drainSessionStoreWriterQueuesForTest } from "../../config/sessions/store-writer-state.test-support.js";
import type { ReplyOperation } from "../../sessions/session-controller.js";
import { disposeAurotroneAgentDatabaseByPath } from "../../state/aurotrone-agent-db-disposal.js";
import {
  closeAurotroneAgentDatabasesAsync,
  isAurotroneAgentDatabaseOpen,
  openAurotroneAgentDatabase,
} from "../../state/aurotrone-agent-db.js";
import { createAgentAccountingPersistenceFixture } from "./agent-runner-result-accounting.persistence.test-support.js";

export function useReplyAccountingDatabase() {
  let suiteRoot: string;
  let storePath: string;
  beforeAll(() => {
    // aurotrone-temp-dir: allow suite database root drains before removal
    suiteRoot = fs.mkdtempSync(
      path.join(fs.realpathSync.native(os.tmpdir()), "aurotrone-accounting-suite-"),
    );
    storePath = path.join(suiteRoot, "aurotrone-agent.sqlite");
    openAurotroneAgentDatabase({ agentId: "main", path: storePath });
  });
  afterAll(async () => {
    await drainSessionStoreWriterQueuesForTest();
    await disposeAurotroneAgentDatabaseByPath(storePath);
    await closeAurotroneAgentDatabasesAsync(suiteRoot);
    expect(isAurotroneAgentDatabaseOpen(storePath)).toBe(false);
    fs.rmSync(suiteRoot, { recursive: true, force: true });
  });
  return {
    get storePath() {
      return storePath;
    },
  };
}

export function createDeliverySuite() {
  const tempDirs = useAutoCleanupTempDirTracker(afterEach);
  const operations: ReplyOperation[] = [];
  let fixtureSequence = 0;
  const database = useReplyAccountingDatabase();
  afterEach(() => {
    for (const operation of operations.splice(0)) {
      operation.complete();
    }
  });
  return {
    get storePath() {
      return database.storePath;
    },
    createFixture: () =>
      createAgentAccountingPersistenceFixture({
        storePath: database.storePath,
        root: tempDirs.make("aurotrone-context-pressure-"),
        fixtureId: ++fixtureSequence,
        registerOperation: (operation) => {
          operations.push(operation);
        },
      }),
    async reopen() {
      await drainSessionStoreWriterQueuesForTest();
      const { storePath } = database;
      await disposeAurotroneAgentDatabaseByPath(storePath);
      openAurotroneAgentDatabase({ agentId: "main", path: storePath });
    },
  };
}
