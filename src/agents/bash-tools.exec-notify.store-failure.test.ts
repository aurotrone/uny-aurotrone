import "../test-utils/prepare-compiled-subprocesses.js";
import { expect, it, vi } from "vitest";
import { setRuntimeConfigSnapshot } from "../config/runtime-snapshot.js";
import { writeSessionEntry } from "../config/sessions/session-accessor.sqlite-entry-store.js";
import { openAurotroneAgentDatabase } from "../state/aurotrone-agent-db.js";
import { openAurotroneStateDatabase } from "../state/aurotrone-state-db.js";
import { withAurotroneTestState } from "../test-utils/aurotrone-test-state.js";
import { addSession } from "./bash-process-registry.js";
import { createProcessSessionFixture } from "./bash-process-registry.test-helpers.js";
import { resetProcessRegistryForTests } from "./bash-process-registry.test-support.js";
import { maybeNotifyOnExit, prepareExecExitNotification } from "./bash-tools.exec-notify.js";

const enqueue = vi.hoisted(() => vi.fn());
// mock-isolation: Capture the completion wake without starting a session turn.
vi.mock("../auto-reply/reply/session-event-batch.js", () => ({
  enqueueBatchedSessionEventForHost: enqueue,
}));
vi.mock("../sessions/owed.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../sessions/owed.js")>()),
  owe: vi.fn(async () => {
    throw new Error("database is locked");
  }),
}));

it("delivers a finished command's result when its owed row cannot be stored", async () => {
  await withAurotroneTestState({ label: "exec-owe-failure" }, async (state) => {
    const sessionKey = "agent:main:exec-owe-failure";
    setRuntimeConfigSnapshot({ agents: { entries: { main: {} } } });
    openAurotroneStateDatabase({ env: state.env });
    writeSessionEntry(openAurotroneAgentDatabase({ agentId: "main", env: state.env }), sessionKey, {
      sessionId: "exec-owe-failure",
      updatedAt: Date.now(),
    });
    enqueue.mockReturnValue({
      id: "wake",
      cancel: () => true,
      accepted: Promise.resolve({ ok: true }),
      settled: Promise.resolve({ status: "completed", executionStarted: true, delivered: true }),
    });
    const process = createProcessSessionFixture({ id: "owe-failure", backgrounded: true });
    Object.assign(process, {
      agentId: "main",
      sessionKey,
      notifyOnExit: true,
      notifyOnExitEmptySuccess: true,
      exitCode: 0,
      startedByRunId: "launch-A",
    });
    try {
      await prepareExecExitNotification(process, false, false);
      addSession(process);

      await maybeNotifyOnExit(process, "completed", false);

      expect(enqueue).toHaveBeenCalledTimes(1);
      expect(enqueue.mock.calls[0]?.[0]).toContain("Exec completed");
      expect(enqueue.mock.calls[0]?.[1]).toMatchObject({
        agentId: "main",
        sessionKey,
        source: "exec",
        sourceRunId: "launch-A",
        execResultStored: false,
      });
    } finally {
      resetProcessRegistryForTests();
    }
  });
});
