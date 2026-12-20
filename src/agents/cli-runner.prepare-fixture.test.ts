import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, it, vi } from "vitest";
import { registerAurotroneAgentDatabaseAsyncResource } from "../state/aurotrone-agent-db-resources.js";
import { closeAurotroneAgentDatabaseByPathAsync } from "../state/aurotrone-agent-db.js";
import { closeAurotroneStateDatabaseByPathAsync } from "../state/aurotrone-state-db-cache.js";
import { openAurotroneStateDatabase } from "../state/aurotrone-state-db.js";
import { createCliRunnerPrepareFixture } from "./cli-runner.test-helpers.js";
import { createEnteredGate } from "./entered-gate.test-support.js";

it("drains owned agent resources before removing preparation directories and preserves unrelated state", async () => {
  const fixture = createCliRunnerPrepareFixture(async () => {
    throw new Error("This fixture cleanup test does not prepare a CLI run");
  });
  const first = fixture.session;
  const sessions = [first, fixture.createSession()];
  const ownedState = sessions.map(({ dir }) => ({
    dir,
    database: openAurotroneStateDatabase({ env: { AUROTRONE_STATE_DIR: dir } }),
  }));
  const gate = createEnteredGate();
  let resourceClosed = false;
  const unregister = registerAurotroneAgentDatabaseAsyncResource({
    agentId: "main",
    path: first.sessionTarget.storePath,
    revoke() {},
    async close() {
      await gate.hold();
      resourceClosed = true;
    },
  });
  const unrelatedDir = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "aurotrone-cli-unrelated-")),
  );
  const unrelated = openAurotroneStateDatabase({ env: { AUROTRONE_STATE_DIR: unrelatedDir } });
  const removed: string[] = [];
  const remove = fs.rmSync;
  const removal = vi.spyOn(fs, "rmSync").mockImplementation((target, options) => {
    const owned = ownedState.find(({ dir }) => dir === target);
    if (owned) {
      expect(resourceClosed, "agent resources must settle before directory removal").toBe(true);
      expect(owned.database.db.isOpen, "state handle must close before directory removal").toBe(
        false,
      );
      removed.push(owned.dir);
    }
    remove(target, options);
  });
  const cleanup = Promise.resolve().then(() => fixture.cleanup());
  void cleanup.catch(() => {});
  try {
    await gate.entered;
    expect(removed).toEqual([]);
    expect(sessions.every(({ dir }) => fs.existsSync(dir))).toBe(true);
    gate.release();
    await cleanup;
    expect(removed).toEqual(sessions.map(({ dir }) => dir));
    expect(sessions.some(({ dir }) => fs.existsSync(dir))).toBe(false);
    unrelated.db.exec(
      "CREATE TEMP TABLE cleanup_probe (value INTEGER); INSERT INTO cleanup_probe VALUES (7);",
    );
    expect(unrelated.db.prepare("SELECT value FROM cleanup_probe").get()).toEqual({ value: 7 });
  } finally {
    gate.release();
    await Promise.allSettled([cleanup]);
    removal.mockRestore();
    for (const { sessionTarget } of sessions) {
      await closeAurotroneAgentDatabaseByPathAsync(sessionTarget.storePath);
    }
    unregister();
    for (const { database } of ownedState) {
      await closeAurotroneStateDatabaseByPathAsync(database.path);
    }
    await fixture.cleanup();
    await closeAurotroneStateDatabaseByPathAsync(unrelated.path);
    fs.rmSync(unrelatedDir, { recursive: true, force: true });
  }
});
