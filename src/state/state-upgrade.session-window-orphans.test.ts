import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, expect, it, vi } from "vitest";
import { openClientCredentialCustody } from "../infra/client-credential-store.js";
import { acquireGatewayLock } from "../infra/gateway-lock.js";
import { withLiveStateReads } from "./artifact-preserving-state-reads.js";
import { closeAurotroneAgentDatabasesAsync } from "./aurotrone-agent-db-lifecycle.js";
import { AUROTRONE_AGENT_SCHEMA_V24_SQL } from "./aurotrone-agent-schema-v24.test-support.js";
import { AUROTRONE_AGENT_SCHEMA_VERSION } from "./aurotrone-schema-versions.js";
import { closeAurotroneStateDatabaseAsync } from "./aurotrone-state-db-cache.js";
import { openAurotroneStateDatabase } from "./aurotrone-state-db.js";
import { upgradeStateDirectory } from "./state-upgrade.js";

const dirs: string[] = [];
afterEach(async () => {
  await closeAurotroneAgentDatabasesAsync();
  await closeAurotroneStateDatabaseAsync();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  for (const dir of dirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

it("preserves and removes orphan session windows when Gateway startup migrates a v24 agent store", async () => {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "aurotrone-orphan-window-"));
  dirs.push(stateDir);
  const env = {
    AUROTRONE_STATE_DIR: stateDir,
    AUROTRONE_CONFIG_PATH: path.join(stateDir, "aurotrone.json"),
  };
  for (const [key, value] of Object.entries(env)) {
    vi.stubEnv(key, value);
  }
  fs.writeFileSync(env.AUROTRONE_CONFIG_PATH, "{}");
  openClientCredentialCustody(env, { createIfMissing: true })?.close();
  openAurotroneStateDatabase({ env });
  await closeAurotroneStateDatabaseAsync();
  const agentPath = path.join(stateDir, "agents", "main", "agent", "aurotrone-agent.sqlite");
  fs.mkdirSync(path.dirname(agentPath), { recursive: true });
  const readRows = (db: DatabaseSync) => ({
    nodes: db.prepare("SELECT session_key FROM session_nodes ORDER BY session_key").all(),
    windows: db.prepare("SELECT session_id FROM session_windows ORDER BY session_id").all(),
  });
  {
    using agent = new DatabaseSync(agentPath);
    agent.exec(AUROTRONE_AGENT_SCHEMA_V24_SQL);
    agent.exec(`PRAGMA user_version = 24;
      PRAGMA foreign_keys = OFF;
      INSERT INTO schema_meta (meta_key, role, schema_version, agent_id, created_at, updated_at)
        VALUES ('primary', 'agent', 24, 'main', 1, 1);
      INSERT INTO session_nodes (session_key, current_session_id, entry_json, updated_at)
        VALUES ('agent:main:retained', 'retained', '{"sessionId":"retained","updatedAt":1}', 1);
      INSERT INTO session_windows (session_id, session_key, created_at, updated_at)
        VALUES ('retained', 'agent:main:retained', 1, 1),
               ('orphan', 'agent:main:missing', 1, 1);`);
  }
  const warn = vi.fn();
  const lock = await acquireGatewayLock({ env, role: "sqlite-maintenance", allowInTests: true });
  expect(lock).not.toBeNull();
  try {
    await expect(
      withLiveStateReads(() =>
        lock!.run(() => upgradeStateDirectory({ env, log: { info() {}, warn } })),
      ),
    ).resolves.toEqual({ status: "upgraded" });
  } finally {
    await lock?.release();
  }
  expect(warn).toHaveBeenCalledWith(expect.stringContaining("Removed 1 orphan session window(s)"));
  {
    using agent = new DatabaseSync(agentPath, { readOnly: true });
    expect(agent.prepare("PRAGMA user_version").get()).toEqual({
      user_version: AUROTRONE_AGENT_SCHEMA_VERSION,
    });
    expect(readRows(agent)).toEqual({
      nodes: [{ session_key: "agent:main:retained" }],
      windows: [{ session_id: "retained" }],
    });
  }
  const recoveries = fs
    .readdirSync(path.dirname(agentPath))
    .filter((name) => name.startsWith("aurotrone-session-window-recovery-"));
  expect(recoveries).toHaveLength(1);
  using backup = new DatabaseSync(
    path.join(path.dirname(agentPath), recoveries[0]!, "database.sqlite"),
    { readOnly: true },
  );
  expect(readRows(backup)).toEqual({
    nodes: [{ session_key: "agent:main:retained" }],
    windows: [{ session_id: "orphan" }, { session_id: "retained" }],
  });
});
