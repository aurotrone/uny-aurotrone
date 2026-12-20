import "../test-utils/prepare-compiled-subprocesses.js";
import { expectDefined } from "@aurotrone/normalization-core/expect";
import { expect, it } from "vitest";
import {
  hasSessionEventOriginatingCaller,
  readSessionEventTargetCommandOwner,
  readSessionEventTargetOperatorAuthority,
} from "../auto-reply/reply/session-event-target.js";
import { setRuntimeConfigSnapshot } from "../config/runtime-snapshot.js";
import { writeSessionEntry } from "../config/sessions/session-accessor.sqlite-entry-store.js";
import { openAurotroneAgentDatabase } from "../state/aurotrone-agent-db.js";
import { openAurotroneStateDatabase } from "../state/aurotrone-state-db.js";
import { withAurotroneTestState } from "../test-utils/aurotrone-test-state.js";
import { prepareAdoptedDurableProcessNotification } from "./bash-process-durable-notify.js";
import { createProcessSessionFixture } from "./bash-process-registry.test-helpers.js";
import { withGatewayToolCallerIdentity } from "./tools/gateway-caller-context.js";

it("adopts completion as host input and observes current notification policy", async () => {
  await withAurotroneTestState({ label: "durable-exec-principal" }, async (state) => {
    const sessionKey = "agent:main:durable-exec";
    const cfg = {
      agents: { entries: { main: {} } },
      commands: { ownerAllowFrom: ["456"] },
    };
    setRuntimeConfigSnapshot(cfg);
    openAurotroneStateDatabase({ env: state.env });
    const database = openAurotroneAgentDatabase({ agentId: "main", env: state.env });
    writeSessionEntry(database, sessionKey, {
      sessionId: "durable-exec",
      updatedAt: Date.now(),
      permissionMode: "full",
    });
    const process = createProcessSessionFixture({ id: "durable-exec", backgrounded: true });
    Object.assign(process, { agentId: "main", sessionKey, notifyOnExit: true });
    await withGatewayToolCallerIdentity(
      {
        agentId: "main",
        sessionKey,
        requesterOrigin: { sessionKey, messageProvider: "telegram", senderId: "456" },
      },
      () => prepareAdoptedDurableProcessNotification(process),
    );
    const target = expectDefined(process.notifySessionTarget, "adopted completion target");
    expect(target.sessionId).toBe("durable-exec");
    expect(hasSessionEventOriginatingCaller(target)).toBe(false);
    expect(readSessionEventTargetCommandOwner(target)).toBeUndefined();
    expect(readSessionEventTargetOperatorAuthority(target)).toBeUndefined();
    setRuntimeConfigSnapshot({ ...cfg, tools: { exec: { notifyOnExit: false } } });
    expect(() => target.assertCurrent?.()).toThrow("notifications are disabled");
  });
});

it("adopts wakes by chat key across transcript successors, only for eligible sessions", async () => {
  await withAurotroneTestState({ label: "durable-exec-eligibility" }, async (state) => {
    setRuntimeConfigSnapshot({ agents: { entries: { main: {} } } });
    openAurotroneStateDatabase({ env: state.env });
    const database = openAurotroneAgentDatabase({ agentId: "main", env: state.env });
    for (const [kind, extra, adopted] of [
      ["successor", { sessionId: "replacement" }, true],
      ["archived", { archivedAt: 1 }, false],
      ["dashboard:spawned", { spawnDepth: 1, spawnedBy: "agent:main:main" }, false],
      ["cron:job:run:ended", {}, false],
      ["subagent:child", {}, false],
      [
        "dashboard:visible",
        { createdVia: "spawn", spawnDepth: 1, spawnedBy: "agent:main:main" },
        true,
      ],
    ] as const) {
      const sessionKey = `agent:main:${kind}`;
      writeSessionEntry(database, sessionKey, {
        sessionId: "original",
        updatedAt: Date.now(),
        ...extra,
      });
      const process = createProcessSessionFixture({ id: kind, backgrounded: true });
      Object.assign(process, { agentId: "main", sessionKey, notifyOnExit: true });
      await prepareAdoptedDurableProcessNotification(process);
      expect(process.notifySessionTarget?.sessionId, kind).toBe(
        adopted ? (kind === "successor" ? "replacement" : "original") : undefined,
      );
      expect(process.notifyOnExit, kind).toBe(adopted);
    }
  });
});
