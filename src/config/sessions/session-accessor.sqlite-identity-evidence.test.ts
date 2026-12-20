import { afterEach, expect, it } from "vitest";
import { trackSqliteStatementExecutions } from "../../../test/helpers/sqlite-statement-execution-counter.js";
import { useAutoCleanupTempDirTracker } from "../../../test/helpers/temp-dir.js";
import {
  closeAurotroneAgentDatabasesForTest,
  openAurotroneAgentDatabase,
} from "../../state/aurotrone-agent-db.js";
import { closeAurotroneStateDatabaseForTest } from "../../state/aurotrone-state-db.js";
import { requireNativeSqliteDatabase } from "../../test-utils/native-sqlite.js";
import { readSessionIdentityEvidenceBatch, replaceSessionEntrySync } from "./session-accessor.js";
import { recordSessionParticipant } from "./session-accessor.sqlite-participants.native.js";

const tempDirs = useAutoCleanupTempDirTracker(afterEach);

afterEach(() => {
  closeAurotroneAgentDatabasesForTest();
  closeAurotroneStateDatabaseForTest();
});

it("reads recorded identities without entry payloads or participant projections", () => {
  const count = 32;
  const env = { AUROTRONE_STATE_DIR: tempDirs.make("aurotrone-session-identity-batch-") };
  const scope = { agentId: "worker-1", env };
  const database = openAurotroneAgentDatabase(scope);
  const probes = Array.from({ length: count }, (_, index) => ({
    ...scope,
    sessionId: `session-${index}`,
    sessionKey: `agent:worker-1:session-${index}`,
    storePath: database.path,
  }));
  for (const probe of probes) {
    replaceSessionEntrySync(probe, {
      sessionId: probe.sessionId,
      updatedAt: 1,
      label: "synthetic session ".repeat(1024),
    });
    recordSessionParticipant(probe, {
      identity: { type: "profile", id: "alice" },
      promptedAt: 1,
    });
  }
  const expected = probes.map(({ sessionKey }) => ({ status: "current", sessionKey }));
  expect(readSessionIdentityEvidenceBatch(probes)).toEqual(expected);
  const queries = trackSqliteStatementExecutions(
    requireNativeSqliteDatabase(database.db),
    ["participants", "nodes"],
    (sql) =>
      sql.includes('from "session_participants"')
        ? "participants"
        : sql.includes('from "session_nodes"')
          ? "nodes"
          : null,
  );
  try {
    expect(readSessionIdentityEvidenceBatch(probes)).toEqual(expected);
    expect(queries.rowCounts.nodes).toBe(count);
    expect(queries.textBytes.nodes).toBeLessThan(count * 100);
    expect(queries.counts.participants).toBe(0);
  } finally {
    queries.restore();
  }
});
