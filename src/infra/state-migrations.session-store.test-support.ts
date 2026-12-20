import fs from "node:fs";
import path from "node:path";
import type { AurotroneConfig } from "../config/config.js";
import type { SessionAcpMeta } from "../config/sessions/types.js";
import {
  closeAurotroneAgentDatabasesAsync,
  closeAurotroneAgentDatabasesForTest,
} from "../state/aurotrone-agent-db.js";
import { closeAurotroneStateDatabaseForTest } from "../state/aurotrone-state-db.js";

export function createEnv(stateDir: string): NodeJS.ProcessEnv {
  return {
    ...process.env,
    HOME: path.dirname(stateDir),
    AUROTRONE_STATE_DIR: stateDir,
  };
}

export function createMigrationContext(root: string) {
  const stateDir = path.join(root, ".aurotrone");
  const env = createEnv(stateDir);
  return { root, stateDir, env };
}

export async function drainSessionMigrationFixture(root: string): Promise<void> {
  await closeAurotroneAgentDatabasesAsync(root);
  closeAurotroneAgentDatabasesForTest();
  closeAurotroneStateDatabaseForTest();
}

export function createLegacyAcpSessionEntry(
  sessionId: string,
  updatedAt: number,
  agent: string,
  runtimeSessionName: string,
  lastActivityAt: number,
) {
  return {
    sessionId,
    updatedAt,
    acp: {
      backend: "test",
      agent,
      runtimeSessionName,
      mode: "persistent",
      state: "idle",
      lastActivityAt,
    } satisfies SessionAcpMeta,
  };
}

export function writeLegacySessionsFixture(params: {
  root: string;
  sessions: Record<string, Record<string, unknown> & { sessionId: string; updatedAt: number }>;
  transcripts?: Record<string, string>;
}) {
  const legacySessionsDir = path.join(params.root, "sessions");
  fs.mkdirSync(legacySessionsDir, { recursive: true });
  fs.writeFileSync(
    path.join(legacySessionsDir, "sessions.json"),
    JSON.stringify(params.sessions, null, 2),
    "utf-8",
  );
  for (const [fileName, content] of Object.entries(params.transcripts ?? {})) {
    fs.writeFileSync(path.join(legacySessionsDir, fileName), content, "utf-8");
  }
  return legacySessionsDir;
}

export function createConfig(): AurotroneConfig {
  return {
    agents: {
      entries: { "worker-1": {} },
    },
    session: {
      mainKey: "desk",
    },
    channels: {
      chatapp: {
        defaultAccount: "alpha",
        accounts: {
          beta: {},
          alpha: {},
        },
      },
    },
  } as AurotroneConfig;
}
