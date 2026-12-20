import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useAutoCleanupTempDirTracker } from "../../test/helpers/temp-dir.js";
import { memorySessionActorOwners } from "../config/sessions/session-actor-memory-owner.js";
import {
  closeAurotroneAgentDatabasesAsync,
  closeAurotroneAgentDatabasesForTest,
  getAurotroneAgentDatabaseIfOpen,
} from "../state/aurotrone-agent-db.js";
import { resolveIncognitoAurotroneAgentSqlitePath } from "../state/aurotrone-agent-db.paths.js";
import {
  closeAurotroneStateDatabaseAsync,
  closeAurotroneStateDatabaseForTest,
} from "../state/aurotrone-state-db.js";
import { recordMessageToolRunOutcome } from "./message-tool-run-outcome-store.js";

const tempDirs = useAutoCleanupTempDirTracker(afterEach);

let env: NodeJS.ProcessEnv;
let target: { agentId: string; env: NodeJS.ProcessEnv };
beforeEach(() => {
  env = { AUROTRONE_STATE_DIR: tempDirs.make("aurotrone-message-tool-outcome-") };
  target = { agentId: "main", env };
});

type Outcome = Parameters<typeof recordMessageToolRunOutcome>[0];

const outcomeInput = (runId: string, overrides: Partial<Outcome> = {}) => ({
  ...target,
  sessionKey: "agent:main:main",
  provider: "openai",
  model: "gpt-5.6-luna",
  outcome: "mute" as const,
  runStatus: "completed" as const,
  occurredAt: 100,
  ...overrides,
  runId,
});

const recordOutcome = (runId: string, overrides?: Parameters<typeof outcomeInput>[1]) =>
  recordMessageToolRunOutcome(outcomeInput(runId, overrides));

afterEach(async () => {
  vi.restoreAllMocks();
  await closeAurotroneAgentDatabasesAsync();
  closeAurotroneAgentDatabasesForTest();
  await closeAurotroneStateDatabaseAsync();
  closeAurotroneStateDatabaseForTest();
});

describe("message-tool run outcome store", () => {
  it("does not recreate an absent incognito session for late outcome metadata", async () => {
    await expect(
      recordOutcome("private", {
        sessionKey: "agent:main:dashboard:incognito-outcome",
        runStatus: "aborted",
      }),
    ).rejects.toThrow("incognito");
    const privateTarget = { ...target, path: resolveIncognitoAurotroneAgentSqlitePath(target) };
    expect(memorySessionActorOwners.read(privateTarget)).toBeUndefined();
    expect(getAurotroneAgentDatabaseIfOpen(privateTarget)).toBeUndefined();
    expect(getAurotroneAgentDatabaseIfOpen(target)).toBeUndefined();
  });
});
