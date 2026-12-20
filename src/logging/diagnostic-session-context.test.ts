import fs from "node:fs";
import path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearRuntimeConfigSnapshot,
  setRuntimeConfigSnapshot,
} from "../config/runtime-snapshot.js";
import {
  appendTranscriptMessage,
  replaceSessionEntry,
} from "../config/sessions/session-accessor.js";
import { memorySessionActorOwners } from "../config/sessions/session-actor-memory-owner.js";
import { readLatestTranscriptAssistantTextAsync } from "../config/sessions/session-transcript-assistant-read.js";
import { makeCronJob } from "../cron/delivery.test-helpers.js";
import { saveCronStore } from "../cron/store.js";
import {
  areDiagnosticsEnabledForProcess,
  setDiagnosticsEnabledForProcess,
} from "../infra/diagnostic-events.js";
import { resolveIncognitoAurotroneAgentSqlitePath } from "../state/aurotrone-agent-db.paths.js";
import {
  createAurotroneTestState,
  type AurotroneTestState,
} from "../test-utils/aurotrone-test-state.js";
import { diagnosticLogger } from "./diagnostic-runtime.js";
import { logWithSessionDiagnosticContext } from "./diagnostic-session-context.js";

async function captureSessionLog(
  params: Omit<Parameters<typeof logWithSessionDiagnosticContext>[0], "level" | "format">,
) {
  const sink = vi.spyOn(diagnosticLogger, "warn").mockImplementation(() => {});
  sink.mockClear();
  await logWithSessionDiagnosticContext({ ...params, level: "warn", format: (fields) => fields });
  expect(sink).toHaveBeenCalledOnce();
  return sink.mock.calls[0]![0];
}

let tempDir: string | undefined;
let testState: AurotroneTestState | undefined;
let diagnosticsEnabled: boolean;

async function seedSessionTranscript(
  agentId: string,
  sessionId: string,
  sessionKey: string,
  content: string,
  incognito = false,
) {
  await replaceSessionEntry(
    { agentId, sessionKey },
    { sessionId, updatedAt: 1, ...(incognito ? { incognito: true } : {}) },
  );
  await appendTranscriptMessage(
    { agentId, sessionId, sessionKey },
    { message: { role: "assistant", content } },
  );
}

async function assistantText(agentId: string, sessionId: string, sessionKey: string) {
  return (await readLatestTranscriptAssistantTextAsync({ agentId, sessionId, sessionKey }))?.text;
}

function databasePath(agentId: string) {
  return path.join(tempDir!, "agents", agentId, "agent", "aurotrone-agent.sqlite");
}

describe("diagnostic session context", () => {
  beforeAll(async () => {
    diagnosticsEnabled = areDiagnosticsEnabledForProcess();
    testState = await createAurotroneTestState({
      layout: "state-only",
      prefix: "aurotrone-diagnostic-session-",
    });
    tempDir = testState.stateDir;
  });

  beforeEach(() => {
    setRuntimeConfigSnapshot({});
    setDiagnosticsEnabledForProcess(true);
    vi.spyOn(diagnosticLogger, "isEnabled").mockReturnValue(true);
  });

  afterEach(() => vi.restoreAllMocks());

  afterAll(async () => {
    if (testState) {
      memorySessionActorOwners.closeDatabase({
        agentId: "incognito-agent",
        path: resolveIncognitoAurotroneAgentSqlitePath({
          agentId: "incognito-agent",
          env: testState.env,
        }),
      });
    }
    await testState?.cleanup();
    clearRuntimeConfigSnapshot();
    setDiagnosticsEnabledForProcess(diagnosticsEnabled);
    testState = undefined;
    tempDir = undefined;
  });

  it("logs cron provenance without an active session", async () => {
    expect(
      await captureSessionLog({
        sessionKey: "agent:auroblocker:cron:unlisted-job:run:unlisted-run",
      }),
    ).toBe("cronJobId=unlisted-job cronRunId=unlisted-run");
  });

  it("formats cron provenance without copying assistant content into stalled session logs", async () => {
    const stateDir = tempDir!;
    await saveCronStore(path.join(stateDir, "cron", "jobs.json"), {
      version: 1,
      jobs: [
        makeCronJob({
          id: "job-123",
          name: `${"a".repeat(136)}😀${"b".repeat(140)}`,
        }),
      ],
    });
    const sessionKey = "agent:auroblocker:cron:job-123:run:run-456";
    await seedSessionTranscript(
      "auroblocker",
      "run-456",
      sessionKey,
      "There are 40\ncached mentions ready.",
    );

    const message = await captureSessionLog({ sessionKey });
    expect(message).toContain("cronJobId=job-123");
    expect(message).toContain("cronRunId=run-456");
    expect(message).toContain(`cronJob="${"a".repeat(136)}..."`);
    expect(message).not.toContain("cached mentions");
    expect(message).not.toContain("lastAssistant=");
    expect(await assistantText("auroblocker", "run-456", sessionKey)).toBe(
      "There are 40\ncached mentions ready.",
    );
  });

  it.each(["dashboard", "subagent", "internal-session-effects"])(
    "never exposes a %s incognito assistant reply to durable diagnostics",
    async (sessionSurface) => {
      const sessionKey = `agent:incognito-agent:${sessionSurface}:incognito-private`;
      const sessionId = `incognito-${sessionSurface}`;
      const privateReply = `memory-only ${sessionSurface} reply`;
      await seedSessionTranscript("incognito-agent", sessionId, sessionKey, privateReply, true);

      expect(await assistantText("incognito-agent", sessionId, sessionKey)).toBe(privateReply);
      expect(await captureSessionLog({ sessionKey })).toBe("");
      expect(fs.existsSync(databasePath("incognito-agent"))).toBe(false);
    },
  );

  it.each([
    ["malformed agent ids", "agent:../main:main"],
    ["channel-owned cron segments", "agent:oauth-agent:slack:cron:job-123:run:run-456"],
  ])("omits context for %s", async (_label, sessionKey) => {
    expect(await captureSessionLog({ sessionKey })).toBe("");
  });

  it("does not create an agent database when its session store is missing", async () => {
    const file = databasePath("missing-agent");
    expect(fs.existsSync(file)).toBe(false);
    expect(await captureSessionLog({ sessionKey: "agent:missing-agent:main" })).toBe("");
    expect(fs.existsSync(file)).toBe(false);
  });
});
