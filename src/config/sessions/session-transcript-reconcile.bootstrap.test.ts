import { randomUUID } from "node:crypto";
import fs from "node:fs";
import { expect, it, vi } from "vitest";
import { createDeferred } from "../../../test/helpers/promise.js";
import { readDatabasePathIdentitySync } from "../../infra/sqlite-worker-identity.js";
import { readAgentDatabaseDeletionSnapshot } from "../../state/agent-deletion-journal.read.js";
import { closeAurotroneAgentDatabaseByPathAsync } from "../../state/aurotrone-agent-db.js";
import { createCurrentAurotroneAgentDatabaseFixtures } from "../../state/aurotrone-agent-db.test-support.js";
import { captureAurotroneStateWorkerContext } from "../../state/aurotrone-state-worker-context.js";
import type { AurotroneStateWorkerContext } from "../../state/aurotrone-state-worker-context.types.js";
import * as stateWorker from "../../state/aurotrone-state-worker-store.js";
import { withAurotroneTestState } from "../../test-utils/aurotrone-test-state.js";
import {
  closeSessionTranscriptReconcileWorkerPool,
  getSessionTranscriptReconcileWorkerPoolSnapshot,
  runSessionTranscriptReconcileOperation,
} from "./session-transcript-reconcile-pool.js";
import { acquireReconcileGatewayOwner } from "./session-transcript-reconcile.fixtures.test-support.js";
import { observeReconcileHostSqlite } from "./session-transcript-reconcile.sql-observer.test-support.js";
import type { SessionTranscriptReconcileWorkerMessage } from "./session-transcript-reconcile.worker.js";

function runDiskTask(context: AurotroneStateWorkerContext, pathname: string) {
  return runSessionTranscriptReconcileOperation(
    async (operation) => {
      const task = await operation.startTask({
        mode: "disk",
        sessionIds: [],
        agentId: "main",
        path: pathname,
        stateDir: context.environment.AUROTRONE_STATE_DIR,
        externallySupervised: true,
        leaseId: randomUUID(),
      });
      const messages: string[] = [];
      task.port.on("message", (message: SessionTranscriptReconcileWorkerMessage) => {
        messages.push(message.type);
        if (message.type === "done" || message.type === "failed") {
          task.port.postMessage({ type: "release" }, []);
        }
      });
      try {
        const release = await task.leaseRelease;
        await task.completion;
        if (release.failure) {
          throw release.failure;
        }
        return messages;
      } finally {
        task.port.close();
        await task.leaseRelease;
      }
    },
    { agentId: "main", path: pathname },
  );
}

function observe(context: AurotroneStateWorkerContext, agentPath: string) {
  return observeReconcileHostSqlite({
    data: [context.admission.databasePath, agentPath],
  });
}

it.each([false, true])(
  "initializes runtime without inventing deletion history for a custom agent, serving Gateway owner=%s",
  async (owned) => {
    await withAurotroneTestState(
      { scenario: "external-service", label: "reconcile-first-creation" },
      async (state) => {
        const agentPath = state.path("agent", "agent.sqlite");
        createCurrentAurotroneAgentDatabaseFixtures(state.path("template.sqlite"), [
          { agentId: "main", path: agentPath },
        ]);
        const originalBytes = fs.readFileSync(agentPath);
        const context = captureAurotroneStateWorkerContext();
        expect(context.admission.identity.key).toMatch(/^path:/u);
        expect(fs.existsSync(context.admission.databasePath)).toBe(false);
        const parent = acquireReconcileGatewayOwner(context, state, owned);
        const observation = observe(context, agentPath);
        try {
          await expect(runDiskTask(context, agentPath)).resolves.toEqual([
            "done",
            "lease-released",
          ]);
          context.admission.assertCurrent();
          expect(context.admission.identity).toEqual(
            readDatabasePathIdentitySync(context.admission.databasePath),
          );
          expect(context.admission.identity.key).toMatch(/^file:/u);
          await closeSessionTranscriptReconcileWorkerPool();
          expect(observation.calls).toEqual([]);
          expect(Object.values(observation.counts())).toEqual(Array(8).fill(0));
        } finally {
          await closeSessionTranscriptReconcileWorkerPool();
          observation.restore();
          parent?.release();
        }
        expect(
          readAgentDatabaseDeletionSnapshot(context.environment, "runtime")?.retainedDeletions,
        ).toMatchObject({ status: "unavailable", cause: "missing" });
        expect(fs.readFileSync(agentPath)).toEqual(originalBytes);
      },
    );
  },
);

it("refuses an agent replacement during canonical first creation", async () => {
  await withAurotroneTestState(
    { scenario: "external-service", label: "reconcile-creation-replacement" },
    async (state) => {
      const agentPath = state.path("agent", "agent.sqlite");
      const retainedPath = state.path("retained-agent.sqlite");
      createCurrentAurotroneAgentDatabaseFixtures(state.path("template.sqlite"), [
        { agentId: "main", path: agentPath },
      ]);
      const context = captureAurotroneStateWorkerContext();
      const original = readDatabasePathIdentitySync(agentPath);
      const prepare = stateWorker.runAurotroneStateWorkerOperation;
      let replaced = false;
      const creation = vi
        .spyOn(stateWorker, "runAurotroneStateWorkerOperation")
        .mockImplementation(async (...args) => {
          const result = await prepare(...args);
          fs.renameSync(agentPath, retainedPath);
          fs.copyFileSync(retainedPath, agentPath, fs.constants.COPYFILE_EXCL);
          replaced = true;
          return result;
        });
      const observation = observe(context, agentPath);
      try {
        await expect(runDiskTask(context, agentPath)).resolves.toEqual([
          "failed",
          "lease-released",
        ]);
        expect(replaced).toBe(true);
        expect(readDatabasePathIdentitySync(agentPath).key).not.toBe(original.key);
        await closeSessionTranscriptReconcileWorkerPool();
        expect(observation.calls).toEqual([]);
      } finally {
        await closeSessionTranscriptReconcileWorkerPool();
        observation.restore();
        creation.mockRestore();
        if (replaced) {
          fs.rmSync(agentPath);
          fs.renameSync(retainedPath, agentPath);
        }
      }
    },
  );
});

it("joins revocation before first creation without dispatching a planner or cleanup task", async () => {
  await withAurotroneTestState(
    { scenario: "external-service", label: "reconcile-creation-revocation" },
    async (state) => {
      const agentPath = state.path("agent", "agent.sqlite");
      createCurrentAurotroneAgentDatabaseFixtures(state.path("template.sqlite"), [
        { agentId: "main", path: agentPath },
      ]);
      const context = captureAurotroneStateWorkerContext();
      const entered = createDeferred();
      const resume = createDeferred();
      const prepare = stateWorker.runAurotroneStateWorkerOperation;
      const creation = vi
        .spyOn(stateWorker, "runAurotroneStateWorkerOperation")
        .mockImplementation(async (...args) => {
          entered.resolve();
          await resume.promise;
          return prepare(...args);
        });
      const observation = observe(context, agentPath);
      const task = runDiskTask(context, agentPath);
      void task.catch(() => {});
      try {
        await entered.promise;
        const closing = closeAurotroneAgentDatabaseByPathAsync(agentPath);
        resume.resolve();
        await expect(task).rejects.toThrow("reconciliation was revoked");
        await closing;
        expect(fs.existsSync(context.admission.databasePath)).toBe(false);
        expect(getSessionTranscriptReconcileWorkerPoolSnapshot().workersCreated).toBe(0);
        expect(observation.calls).toEqual([]);
      } finally {
        resume.resolve();
        await task.catch(() => {});
        await closeSessionTranscriptReconcileWorkerPool();
        observation.restore();
        creation.mockRestore();
      }
    },
  );
});
