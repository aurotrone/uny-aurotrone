import type { DatabaseSync } from "node:sqlite";
import { createDeferred } from "aurotrone/plugin-sdk/extension-shared";
import { requireNodeSqlite } from "aurotrone/plugin-sdk/memory-core-host-engine-storage";
import { resolveRuntimeWorkerUrl } from "aurotrone/plugin-sdk/process-runtime";
import { upsertSessionEntry } from "aurotrone/plugin-sdk/session-store-runtime";
import { withSessionTranscriptWriteLock } from "aurotrone/plugin-sdk/session-transcript-runtime";
import * as sqliteRuntime from "aurotrone/plugin-sdk/sqlite-runtime";
import { vi } from "vitest";
import { memoryCpuProcessEntrypoints } from "./manager-cpu-entrypoints.js";

export function observePublishedReservations(
  publishedDb: DatabaseSync,
  onReserved: (terminalSignal: AbortSignal) => void,
) {
  const observe =
    <Args extends unknown[], Result>(run: (...args: Args) => Result, terminalSignal: AbortSignal) =>
    (...args: Args) => {
      const result = run(...args);
      onReserved(terminalSignal);
      return result;
    };
  const publishedPath = publishedDb.location();
  const open = sqliteRuntime.openAurotroneAgentSqliteWorkerStoreV2;
  vi.spyOn(sqliteRuntime, "openAurotroneAgentSqliteWorkerStoreV2").mockImplementation(
    async (...args) => {
      const worker = await open(...args);
      if (
        args[0].path === publishedPath &&
        args[2].moduleUrl.href ===
          resolveRuntimeWorkerUrl(memoryCpuProcessEntrypoints.publication).href
      ) {
        const run = worker.run.bind(worker);
        vi.spyOn(worker, "run").mockImplementation(observe(run, worker.terminalSignal));
        const execute = worker.execute.bind(worker);
        vi.spyOn(worker, "execute").mockImplementation(observe(execute, worker.terminalSignal));
      }
      return worker;
    },
  );
}

export function observePublishedSql(publishedDb: DatabaseSync) {
  const { StatementSync } = requireNodeSqlite();
  const statements = new WeakMap<object, string>();
  const prepare = publishedDb.prepare.bind(publishedDb);
  const preparing = vi.spyOn(publishedDb, "prepare").mockImplementation((sql) => {
    const statement = prepare(sql);
    statements.set(statement, sql);
    return statement;
  });
  const executions = (["get", "all", "run", "iterate"] as const).map(
    (method) => [method, vi.spyOn(StatementSync.prototype, method)] as const,
  );
  const exec = vi.spyOn(publishedDb, "exec");
  const executionSpies = [...executions.map(([, spy]) => spy), exec];
  return {
    calls: () => [
      ...executions.flatMap(([method, observed]) =>
        observed.mock.contexts.flatMap((statement) => {
          const sql = statement instanceof StatementSync ? statements.get(statement) : undefined;
          return sql === undefined ? [] : [{ method, sql }];
        }),
      ),
      ...exec.mock.calls.map(([sql]) => ({ method: "exec", sql })),
    ],
    clear: () => executionSpies.forEach((spy) => spy.mockClear()),
    restore: () => [preparing, ...executionSpies].forEach((spy) => spy.mockRestore()),
  };
}

export async function reservePublishedWriter(mutate?: () => void | Promise<void>) {
  const target = {
    agentId: "main",
    sessionKey: "agent:main:cache-admission",
    sessionId: "cache-admission",
  };
  await upsertSessionEntry({
    ...target,
    entry: { sessionId: target.sessionId, updatedAt: Date.now() },
  });
  const entered = createDeferred<void>();
  const released = createDeferred<void>();
  const done = withSessionTranscriptWriteLock(target, async () => {
    entered.resolve();
    await released.promise;
    await mutate?.();
  });
  void done.catch(() => undefined);
  await Promise.race([entered.promise, done]);
  return { done, release: released.resolve };
}
