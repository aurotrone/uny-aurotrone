import {
  resolveSqliteReadScope,
  toDatabaseOptions,
} from "../config/sessions/session-accessor.sqlite-scope.js";
import {
  openAurotroneAgentDatabase,
  runAurotroneAgentWriteTransaction,
  type AurotroneAgentDatabase,
} from "../state/aurotrone-agent-db.js";
import type {
  SqliteTrajectoryRuntimeAppend,
  SqliteTrajectoryRuntimeScope,
} from "./runtime-store.contract.js";
import { appendSqliteTrajectoryRuntimeEventsWithWriter as appendWithWriter } from "./runtime-store.sqlite.js";
import type { TrajectoryEvent } from "./types.js";

export function appendSqliteTrajectoryRuntimeEvents(
  scope: SqliteTrajectoryRuntimeScope & Pick<SqliteTrajectoryRuntimeAppend, "discardPrevious">,
  events: readonly TrajectoryEvent[],
): void {
  const serialized = events.map((event) => ({
    runId: event.runId,
    ts: event.ts,
    type: event.type,
    line: JSON.stringify(event),
  }));
  if (events.length === 0) {
    return;
  }
  const options = toDatabaseOptions(resolveSqliteReadScope(scope));
  const write = <T>(label: string, operation: (database: AurotroneAgentDatabase) => T): T =>
    runAurotroneAgentWriteTransaction(
      (database) => {
        scope.assertCommitAllowed?.();
        const result = operation(database);
        scope.assertCommitAllowed?.();
        return result;
      },
      options,
      { operationLabel: label },
    );
  const input = { ...scope, events: serialized };
  appendWithWriter(input, openAurotroneAgentDatabase(options), write);
}

export const trajectoryEventBytes = (events: readonly TrajectoryEvent[], initial = 0) =>
  events.reduce((bytes, event) => bytes + Buffer.byteLength(JSON.stringify(event)) + 1, initial);

export function createTrajectoryEvent(options: {
  payloadSize?: number;
  runId?: string;
  seq?: number;
  sessionId?: string;
  ts?: string;
  type: string;
}): TrajectoryEvent {
  const sessionId = options.sessionId ?? "session-1";
  return {
    traceSchema: "aurotrone-trajectory",
    schemaVersion: 1,
    traceId: sessionId,
    source: "runtime",
    type: options.type,
    ts: options.ts ?? "2026-07-03T00:00:00.000Z",
    seq: options.seq ?? 1,
    sourceSeq: options.seq ?? 1,
    sessionId,
    sessionKey: `agent:main:${sessionId}`,
    runId: options.runId ?? "run-1",
    data: { payload: "x".repeat(options.payloadSize ?? 120) },
  };
}
