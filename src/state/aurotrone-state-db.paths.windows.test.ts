import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import * as pathExistence from "../infra/path-existence.js";
import { runSqliteImmediateTransactionSync } from "../infra/sqlite-transaction.js";
import { mockProcessPlatform } from "../test-utils/vitest-spies.js";
import {
  reconstructAgentDeletionJournal,
  resolveAgentDeletionRecoveryHolds,
} from "./agent-deletion-journal-recovery.js";
import { readAgentDeletionMissingJournalHolds } from "./agent-deletion-journal-recovery.kernel.js";
import {
  resolveAurotroneAgentDatabaseStoredPath,
  resolveAurotroneRegisteredAgentDatabasePath,
} from "./aurotrone-state-db.paths.js";
import { AUROTRONE_STATE_SCHEMA_SQL } from "./aurotrone-state-schema.js";

vi.hoisted(() => {
  vi.resetModules();
});

vi.mock("node:path", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:path")>();
  return { ...actual, default: actual.win32 };
});

beforeEach(() => {
  mockProcessPlatform("win32");
  vi.spyOn(pathExistence, "resolveIdentityPathViaExistingAncestorSync").mockImplementation(
    (root) => root,
  );
});
afterEach(() => vi.restoreAllMocks());

it.each([
  [String.raw`\\kost\share\Aurotrone`, String.raw`\\Kost\share\Aurotrone\agents\main\agent.sqlite`],
  [
    String.raw`\\server\share\Aurotrone`,
    String.raw`\\?\UNC\server\share\..\..\server\share\Aurotrone\agent.sqlite`,
  ],
  [String.raw`C:\Aurotrone`, String.raw`\\.\C:\..\UNC\server\share\agent.sqlite`],
  [
    String.raw`C:\Aurotrone`,
    String.raw`\\?\Volume{00000000-0000-0000-0000-000000000001}\agent.sqlite`,
  ],
])("retains raw locator identity under %s for %s", (stateDir, agentPath) => {
  vi.spyOn(pathExistence, "resolveIdentityPathViaExistingAncestorSync").mockImplementation(
    (root) => {
      expect(root, "only the trusted state root may be probed").toBe(stateDir);
      return stateDir;
    },
  );
  const registry = path.join(stateDir, "state", "aurotrone.sqlite");
  const stored = resolveAurotroneAgentDatabaseStoredPath(registry, agentPath);
  expect(stored).toBe(agentPath);
  expect(resolveAurotroneRegisteredAgentDatabasePath(registry, stored)).toBe(agentPath);
});

it("relativizes an admitted path under its canonical root", () => {
  const canonicalRoot = String.raw`D:\Canonical`;
  const relative = String.raw`linked\..\agent.sqlite`;
  const registry = String.raw`C:\Alias\state\aurotrone.sqlite`;
  const resolveRoot = vi.spyOn(pathExistence, "resolveIdentityPathViaExistingAncestorSync");
  for (const root of [canonicalRoot, path.toNamespacedPath(canonicalRoot)]) {
    resolveRoot.mockReturnValue(root);
    for (const sourceRoot of [canonicalRoot, path.toNamespacedPath(canonicalRoot)]) {
      const candidate = `${sourceRoot}\\${relative}`;
      expect(resolveAurotroneAgentDatabaseStoredPath(registry, candidate)).toBe(relative);
    }
  }
});

it("preserves and releases reconstructed holds with Windows registry paths", () => {
  using db = new DatabaseSync(":memory:");
  db.exec(AUROTRONE_STATE_SCHEMA_SQL);
  db.exec("DROP TABLE agent_deletion_journal");
  const database = { db, path: String.raw`C:\Users\operator\.aurotrone\state\aurotrone.sqlite` };
  const held = ["main", "ayudante", "contador"].map((agentId) => ({
    agentId,
    path: `C:\\Users\\operator\\.aurotrone\\agents\\${agentId}\\agent\\aurotrone-agent.sqlite`,
  }));
  runSqliteImmediateTransactionSync(db, () => reconstructAgentDeletionJournal(database, held));
  expect(readAgentDeletionMissingJournalHolds(database)).toEqual(held);
  runSqliteImmediateTransactionSync(db, () =>
    resolveAgentDeletionRecoveryHolds(database, "main", [held[0]!.path]),
  );
  expect(readAgentDeletionMissingJournalHolds(database)).toEqual(held.slice(1));
});
