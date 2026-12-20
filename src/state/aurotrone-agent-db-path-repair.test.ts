import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, it } from "vitest";
import { noteDoctorAgentDatabasePathHealth } from "../commands/doctor-agent-database-paths.js";
import { createUpdateRun, finishUpdateRun } from "../infra/update-run-ledger.js";
import {
  closeAurotroneAgentDatabasesForTest,
  openAurotroneAgentDatabase,
} from "./aurotrone-agent-db.js";
import { createAgentCreationWitnessFixture } from "./aurotrone-agent-execution.creation-fixture.test-support.js";
import { openAurotroneStateDatabase } from "./aurotrone-state-db.js";

function fixture() {
  const { env } = createAgentCreationWitnessFixture();
  const root = env.AUROTRONE_STATE_DIR;
  const state = openAurotroneStateDatabase({ env });
  const register = (basename: string, contents?: string) => {
    const pathname = path.join(root, basename);
    state.db.prepare("INSERT INTO agent_databases VALUES ('main', ?, 26, 1, 0)").run(pathname);
    if (contents !== undefined) {
      fs.writeFileSync(pathname, contents);
    }
    return pathname;
  };
  const registeredPaths = () => state.db.prepare("SELECT path FROM agent_databases").all();
  const open = (basename: string) =>
    openAurotroneAgentDatabase({ env, agentId: "main", path: path.join(root, basename) });
  const repair = (overrides: NodeJS.ProcessEnv = {}) =>
    noteDoctorAgentDatabasePathHealth({ env: { ...env, ...overrides }, shouldRepair: true });
  return { root, env, state, register, registeredPaths, open, repair };
}

it("removes sentinel registrations on every platform, deleting only empty files", () => {
  const f = fixture();
  const emptyPath = f.open("(multiple).main.sqlite").path;
  closeAurotroneAgentDatabasesForTest();
  const populatedPath = f.register("(multiple).main.2.sqlite");
  const populated = f.open(path.basename(populatedPath));
  populated.db.exec(
    "CREATE TABLE retained_payload (value TEXT); INSERT INTO retained_payload VALUES ('keep')",
  );
  closeAurotroneAgentDatabasesForTest();
  const populatedBytes = fs.readFileSync(populatedPath);
  const unreadablePath = f.register("(multiple).sqlite", "not a database");
  f.register("(multiple).main.3.sqlite");
  const zeroBytePath = f.register("(multiple).main.4.sqlite", "");
  const journalPath = f.register("(multiple).main.5.sqlite", "");
  fs.writeFileSync(`${journalPath}-wal`, "retained journal");
  f.register("ordinary.sqlite");

  const warnings = f.repair().join("\n");

  expect(f.registeredPaths()).toEqual([{ path: path.join(f.root, "ordinary.sqlite") }]);
  expect([emptyPath, zeroBytePath, journalPath].map(fs.existsSync)).toEqual([false, false, true]);
  expect(fs.readFileSync(`${journalPath}-wal`, "utf8")).toBe("retained journal");
  expect(fs.readFileSync(populatedPath)).toEqual(populatedBytes);
  expect(fs.readFileSync(unreadablePath, "utf8")).toBe("not a database");
  expect(warnings).toContain(populatedPath);
  expect(warnings).toContain(unreadablePath);
  expect(warnings).toContain(journalPath);
  expect(f.repair()).toEqual([]);
});

it("defers only repairable registrations during active and candidate updates", () => {
  const f = fixture();
  const candidate = { AUROTRONE_UPDATE_PARENT_SUPPORTS_DOCTOR_CONFIG_WRITE: "1" };
  const run = createUpdateRun({ trigger: "cli" }, { env: f.env });
  expect([f.repair(), f.repair(candidate)]).toEqual([[], []]);
  const pathname = f.register("(multiple).sqlite", "");
  const before = f.registeredPaths();
  expect(f.repair()).toEqual([
    expect.stringContaining(`for 1 registration(s) while update ${run.runId} is in progress`),
  ]);
  expect(f.registeredPaths()).toEqual(before);
  expect(fs.existsSync(pathname)).toBe(true);
  finishUpdateRun(run.runId, { status: "succeeded" }, { env: f.env });
  expect(f.repair(candidate)).toEqual([
    expect.stringContaining("for 1 registration(s) during update Doctor"),
  ]);
  expect(f.registeredPaths()).toEqual(before);
  expect(fs.existsSync(pathname)).toBe(true);
});

it("decides from a read and opens no write transaction for a clean registry", () => {
  const f = fixture();
  f.register("ordinary.sqlite");
  const holder = new DatabaseSync(f.state.path);
  holder.exec("BEGIN IMMEDIATE");
  try {
    expect(f.repair()).toEqual([]);
  } finally {
    holder.exec("ROLLBACK");
    holder.close();
  }

  const sentinels = [
    f.register("(multiple).sqlite", ""),
    f.register("(multiple).main.2.sqlite", ""),
  ];
  expect(f.repair()).toEqual([]);
  expect(f.registeredPaths()).toEqual([{ path: path.join(f.root, "ordinary.sqlite") }]);
  expect(sentinels.map(fs.existsSync)).toEqual([false, false]);
});
