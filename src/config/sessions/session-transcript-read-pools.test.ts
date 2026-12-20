import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { Worker } from "node:worker_threads";
import { expect, it, vi } from "vitest";
import { createDeferred } from "../../../test/helpers/promise.js";
import { createEnteredGate } from "../../agents/entered-gate.test-support.js";
import { runWithSqliteDatabaseAdmissionTurn } from "../../infra/sqlite-database-admission-turn.js";
import * as readAdmission from "../../state/agent-database-admission.js";
import { closeAurotroneAgentDatabaseByPathAsync } from "../../state/aurotrone-agent-db-lifecycle.js";
import {
  invalidateAurotroneAgentDatabaseValidation,
  setAurotroneAgentDatabaseValidation,
} from "../../state/aurotrone-agent-db-validation-cache.js";
import { resolveAurotroneAgentSqlitePath } from "../../state/aurotrone-agent-db.paths.js";
import { createAurotroneDatabaseMaintenanceScope } from "../../state/aurotrone-state-db-async-lifecycle.js";
import { closeAurotroneStateDatabaseAsync } from "../../state/aurotrone-state-db-cache.js";
import {
  type AurotroneTestState,
  withAurotroneTestState,
} from "../../test-utils/aurotrone-test-state.js";
import { replaceSessionEntrySync } from "./session-accessor.js";
import { withTranscriptDatabase } from "./session-transcript-fixture.test-support.js";
import { createSessionTranscriptReadPool } from "./session-transcript-read-worker-runtime.js";
import type { SessionSqliteTargetWorkerInput } from "./session-transcript-worker-read.types.js";
import { withSessionHistoryWorkerDatabase } from "./session-transcript-worker-runtime.js";

async function withReaders(
  run: (
    state: AurotroneTestState,
    read: (path: string) => Promise<unknown>,
    workers: () => Worker[],
  ) => Promise<void>,
) {
  await withAurotroneTestState({ label: "foreground-reader" }, async (state) => {
    const pool = createSessionTranscriptReadPool<SessionSqliteTargetWorkerInput>(1);
    const posts = vi.spyOn(Worker.prototype, "postMessage");
    const workers = () =>
      posts.mock.contexts.map((worker) => {
        assert(worker instanceof Worker, "Expected a real foreground Worker");
        return worker;
      });
    const read = (storePath: string) =>
      pool.run(
        { kind: "sqlite-target", storePath, env: state.env, registeredDatabases: [] },
        { timeoutMs: 60_000 },
        { storePaths: [storePath], admissionPaths: [storePath] },
      );
    try {
      await run(state, read, workers);
    } finally {
      const retained = new Set(workers());
      posts.mockRestore();
      await closeAurotroneStateDatabaseAsync();
      await Promise.all(
        [...retained]
          .filter((worker) => worker.threadId !== -1)
          .map((worker) => worker.terminate()),
      );
    }
  });
}

it.each(["exact", "family", "alias", "history-reuse", "history-first"] as const)(
  "joins foreground reader exit on %s close and reuses the pool afterward",
  async (selection) => {
    await withReaders(async (state, read, workers) => {
      const sharesHistory = selection === "history-reuse" || selection === "history-first";
      const alias = state.path("alias");
      if (selection === "alias") {
        await fs.symlink(state.stateDir, alias, "junction");
      }
      const storePath =
        selection === "alias"
          ? path.join(alias, "transcript.sqlite")
          : sharesHistory
            ? resolveAurotroneAgentSqlitePath({ agentId: "main", env: state.env })
            : state.statePath(selection === "family" ? "transcript.json" : "transcript.sqlite");
      const closingPath = sharesHistory
        ? storePath
        : state.statePath(selection === "family" ? "transcript.main.sqlite" : "transcript.sqlite");
      const otherPath = state.statePath("other.sqlite");
      const maintenance = createAurotroneDatabaseMaintenanceScope();
      if (selection !== "history-first") {
        await maintenance.run(() => read(storePath));
      }
      if (sharesHistory) {
        await withSessionHistoryWorkerDatabase(
          { agentId: "main", path: storePath, env: state.env },
          async (owner) => {
            if (selection === "history-first") {
              await maintenance.run(() => read(storePath));
            }
            await maintenance.close();
            await expect(owner.prewarm({ env: state.env })).resolves.toBeUndefined();
          },
        );
      } else {
        await read(storePath);
        await maintenance.close();
      }
      const first = workers()[0];
      expect(first!.threadId).toBeGreaterThan(0);
      await closeAurotroneAgentDatabaseByPathAsync(closingPath);
      expect(first!.threadId).toBe(-1);

      await read(otherPath);
      const replacement = workers().at(-1)!;
      await closeAurotroneAgentDatabaseByPathAsync(closingPath);
      expect(replacement.threadId).toBeGreaterThan(0);
      await read(otherPath);
      await closeAurotroneStateDatabaseAsync();
      expect(replacement.threadId).toBe(-1);
    });
  },
);

it("revokes a foreground read waiting for database admission before it can reopen the store", async () => {
  await withReaders(async (state, read) => {
    const storePath = path.join(state.stateDir, "pending.sqlite");
    const startedGate = createEnteredGate();
    const preceding = runWithSqliteDatabaseAdmissionTurn([storePath], startedGate.wait);
    let pending: Promise<unknown> | undefined;
    try {
      await startedGate.entered;
      pending = read(storePath);
      const rejected = expect(pending).rejects.toThrow(
        "Session transcript database read was revoked",
      );
      await closeAurotroneAgentDatabaseByPathAsync(storePath);
      startedGate.release();
      await preceding;
      await rejected;
    } finally {
      startedGate.release();
      await preceding;
      await pending?.catch(() => undefined);
    }
  });
});

it("captures renewed physical validation after queued read admission", async () => {
  await withTranscriptDatabase("renewed-reader", async ({ state, database, scope }) => {
    replaceSessionEntrySync(scope, { sessionId: scope.sessionId, updatedAt: 1 });
    const read = () =>
      withSessionHistoryWorkerDatabase(
        { agentId: database.agentId, path: database.path, env: state.env },
        (owner) => owner.readEntryPresence({ ...scope, databaseAgentId: database.agentId }),
      );
    await expect(read()).resolves.toBe(true);
    const entered = createDeferred();
    const release = createDeferred();
    const admit = readAdmission.runWithAgentDatabaseReadAdmissionTurn;
    let waiting = false;
    const held = vi
      .spyOn(readAdmission, "runWithAgentDatabaseReadAdmissionTurn")
      .mockImplementation(async (paths, operation, families, signal, options) => {
        if (!waiting) {
          waiting = true;
          entered.resolve();
          await release.promise;
        }
        return admit(paths, operation, families, signal, options);
      });
    const pending = read();
    try {
      await Promise.race([
        entered.promise,
        pending.then(() => {
          throw new Error("Read admission was not held");
        }),
      ]);
      invalidateAurotroneAgentDatabaseValidation(database.path, "a maintenance write");
      setAurotroneAgentDatabaseValidation(database);
      release.resolve();
      await expect(pending).resolves.toBe(true);
    } finally {
      release.resolve();
      await pending.catch(() => {});
      held.mockRestore();
    }
  });
});
