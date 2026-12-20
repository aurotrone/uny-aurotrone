import "../test-utils/prepare-compiled-subprocesses.js";
import { expect, it, vi } from "vitest";
import { setRuntimeConfigSnapshot } from "../config/runtime-snapshot.js";
import { writeSessionEntry } from "../config/sessions/session-accessor.sqlite-entry-store.js";
import { openAurotroneAgentDatabase } from "../state/aurotrone-agent-db.js";
import { openAurotroneStateDatabase } from "../state/aurotrone-state-db.js";
import { withAurotroneTestState } from "../test-utils/aurotrone-test-state.js";
import { addSession, markProcessAwaitedByYield } from "./bash-process-registry.js";
import { createProcessSessionFixture } from "./bash-process-registry.test-helpers.js";
import { resetProcessRegistryForTests } from "./bash-process-registry.test-support.js";
import { maybeNotifyOnExit, prepareExecExitNotification } from "./bash-tools.exec-notify.js";

const enqueue = vi.hoisted(() => vi.fn());
const logInfo = vi.hoisted(() => vi.fn());
// mock-isolation: Capture the completion wake without starting a session turn.
vi.mock("../auto-reply/reply/session-event-batch.js", () => ({
  enqueueBatchedSessionEventForHost: enqueue,
}));
vi.mock("../logger.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../logger.js")>()),
  logInfo,
}));

it("logs ids when a yielded session's command exit wake is handed to delivery", async () => {
  await withAurotroneTestState({ label: "exec-yield-trail" }, async (state) => {
    const sessionKey = "agent:main:exec-yield-trail";
    setRuntimeConfigSnapshot({ agents: { entries: { main: {} } } });
    openAurotroneStateDatabase({ env: state.env });
    writeSessionEntry(openAurotroneAgentDatabase({ agentId: "main", env: state.env }), sessionKey, {
      sessionId: "exec-yield-trail",
      updatedAt: Date.now(),
    });
    enqueue.mockReturnValue({
      id: "wake",
      cancel: () => true,
      accepted: Promise.resolve({ ok: true }),
      settled: Promise.resolve({ status: "completed", executionStarted: true, delivered: true }),
    });
    const process = createProcessSessionFixture({
      id: "yield-trail",
      command: "echo secret-command-text",
      backgrounded: true,
    });
    Object.assign(process, {
      agentId: "main",
      sessionKey,
      notifyOnExit: true,
      notifyOnExitEmptySuccess: true,
      exitCode: 0,
    });
    try {
      await prepareExecExitNotification(process, false, false);
      addSession(process);
      await markProcessAwaitedByYield(process, "yielded-run");

      await maybeNotifyOnExit(process, "completed", false);

      const lines = logInfo.mock.calls.map(([line]) => String(line));
      expect(lines).toEqual([
        expect.stringMatching(
          /^exec: delivering exit wake exec:\S+ for yield-trail \(normal session; yielded run yielded-run\)\.$/,
        ),
      ]);
      expect(lines.join("\n")).not.toContain("secret-command-text");
    } finally {
      resetProcessRegistryForTests();
    }
  });
});
