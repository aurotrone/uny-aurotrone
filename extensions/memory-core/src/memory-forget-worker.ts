import { createLazyRuntimeModule } from "aurotrone/plugin-sdk/lazy-runtime";
import { resolveRuntimeWorkerUrl } from "aurotrone/plugin-sdk/process-runtime";
import {
  openAurotroneAgentSqliteWorkerStoreV2,
  resolveAurotroneAgentSqlitePath,
  type AurotroneAgentDatabaseExecution,
  type SqliteWorkerStore,
} from "aurotrone/plugin-sdk/sqlite-runtime";
import type {
  MemoryEntryOriginBinding,
  MemoryEntryOriginOperations,
} from "./memory-entry-origins-task.js";
import { withMemoryIndexGeneration } from "./memory/manager-index-generation-lease.js";

const loadEntrypoints = createLazyRuntimeModule(
  () => import("./memory/manager-cpu-entrypoints.js"),
);

export async function withMemoryForgetWorker<T>(
  options: Parameters<typeof openAurotroneAgentSqliteWorkerStoreV2>[0],
  execution: AurotroneAgentDatabaseExecution,
  input: Extract<MemoryEntryOriginBinding, { kind: "forget" }>,
  operation: (scope: Pick<SqliteWorkerStore<MemoryEntryOriginOperations>, "execute">) => Promise<T>,
): Promise<T> {
  const { memoryCpuProcessEntrypoints } = await loadEntrypoints();
  const assertCurrent = () => execution.assertCurrent();
  const worker = await openAurotroneAgentSqliteWorkerStoreV2<MemoryEntryOriginOperations>(
    options,
    { version: 2, assertCurrent },
    {
      moduleUrl: resolveRuntimeWorkerUrl(memoryCpuProcessEntrypoints.entryOrigins),
      input,
    },
  );
  try {
    await worker.prepare();
    return await withMemoryIndexGeneration(
      resolveAurotroneAgentSqlitePath(options),
      "mutation",
      () => worker.run(operation, assertCurrent),
    );
  } finally {
    await worker.close();
  }
}
