import { createSqliteWorkerWriteAdmission } from "../infra/sqlite-worker-store.js";
import { executeExistingAurotroneStateRead } from "../state/aurotrone-state-db-readonly.js";
import type { AurotroneStateDatabaseOptions } from "../state/aurotrone-state-db.js";
import type { AurotroneStateAsyncLeaseContext } from "../state/aurotrone-state-lease-context.js";
import { runWithAurotroneStateLeaseWorker } from "../state/aurotrone-state-lease-worker-operation.js";
import { captureAurotroneStateWorkerContext } from "../state/aurotrone-state-worker-context.js";
import type { AurotroneStateWorkerOperations } from "../state/aurotrone-state-worker-contract.js";
import { runAurotroneStateWorkerOperation } from "../state/aurotrone-state-worker-store.js";
import type { TranscriptExportChunk, TranscriptExportCommand } from "./store-export-contract.js";
import { TranscriptLibraryError } from "./store-read.js";
import type { TranscriptReadRequests } from "./store-worker-contract.js";
import type { TranscriptExportWriteKey } from "./store-worker.types.js";
import type { TranscriptWriteOperations } from "./store-write.worker-contract.js";

function unwrapTranscriptRead<Value>(
  result:
    | { ok: true; value: Value }
    | {
        ok: false;
        error: { type: TranscriptLibraryError["type"]; message: string; maxBytes?: number };
      },
): Value {
  if (!result.ok) {
    throw new TranscriptLibraryError(
      result.error.type,
      result.error.message,
      result.error.maxBytes,
    );
  }
  return result.value;
}

export function createTranscriptStoreOperation(
  options: Pick<AurotroneStateDatabaseOptions, "env" | "path" | "readOnly">,
  assertOwner?: () => void,
) {
  const context = captureAurotroneStateWorkerContext(options);
  const readOnly = options.readOnly;
  const assertCurrent = () => {
    context.admission.assertCurrent();
    assertOwner?.();
  };
  const read = async <Key extends keyof TranscriptReadRequests>(
    type: Key,
    request: AurotroneStateWorkerOperations[Key]["input"],
  ): Promise<TranscriptReadRequests[Key]["output"]> => {
    const input = { ...request, readOnly };
    const result = await runAurotroneStateWorkerOperation(
      context,
      (scope) => scope.execute<Key>({ type, input }),
      { assertCurrent },
    );
    assertCurrent();
    if (!result.ok) {
      throw new TranscriptLibraryError(
        result.error.type,
        result.error.message,
        result.error.maxBytes,
      );
    }
    return result.value;
  };
  const source = { env: context.environment, path: context.admission.databasePath };
  return {
    context,
    assertCurrent,
    databaseOptions: { env: context.environment, path: context.admission.databasePath, readOnly },
    async streamExport(
      command: TranscriptExportCommand,
      consume: (chunk: TranscriptExportChunk, signal: AbortSignal) => Promise<void>,
      signal?: AbortSignal,
    ) {
      if (!context.admission.identity.key.startsWith("file:") && !readOnly) {
        await runAurotroneStateWorkerOperation(context, async () => undefined, { assertCurrent });
      }
      const reply = await executeExistingAurotroneStateRead(
        { path: context.admission.databasePath, env: context.environment },
        command,
        {
          context,
          signal,
          live: true,
          async onChunkAsync(value, chunkSignal) {
            assertCurrent();
            // SAFETY: The fixed worker command owns the wire shape; callbacks stay in this process.
            await consume(value as TranscriptExportChunk, chunkSignal);
            assertCurrent();
          },
        },
      );
      assertCurrent();
      if (!reply?.ok || reply.type !== "meetingTranscripts.export") {
        throw new Error("Transcript export ended before completion.");
      }
      if (!reply.result.ok) {
        const { type, message, maxBytes } = reply.result.error;
        throw new TranscriptLibraryError(type, message, maxBytes);
      }
      return reply.result.read;
    },
    async writeExport<Key extends TranscriptExportWriteKey>(
      type: Key,
      request: TranscriptWriteOperations[Key]["input"],
      lease: AurotroneStateAsyncLeaseContext,
    ): Promise<void> {
      const input = { ...request, readOnly };
      assertCurrent();
      await runWithAurotroneStateLeaseWorker(lease, context, (scope, identity) =>
        scope.execute<Key>({ type, input: { ...input, lease: identity } }),
      );
    },
    read,
    async readEntries(
      params: TranscriptReadRequests["transcripts.readEntries"]["input"],
    ): Promise<TranscriptReadRequests["transcripts.readEntries"]["output"]> {
      assertCurrent();
      const reply = await executeExistingAurotroneStateRead(
        source,
        { type: "meetingTranscripts.readEntries", input: params },
        { context, current: true },
      );
      assertCurrent();
      return reply?.result
        ? unwrapTranscriptRead(reply.result)
        : read("transcripts.readEntries", { params });
    },
    async libraryEntry(
      params: TranscriptReadRequests["transcripts.libraryEntry"]["input"],
    ): Promise<TranscriptReadRequests["transcripts.libraryEntry"]["output"]> {
      assertCurrent();
      const reply = await executeExistingAurotroneStateRead(
        source,
        { type: "meetingTranscripts.libraryEntry", input: params },
        { context, current: true },
      );
      assertCurrent();
      return reply?.result
        ? unwrapTranscriptRead(reply.result)
        : read("transcripts.libraryEntry", { params });
    },
    async write<Key extends keyof TranscriptWriteOperations>(
      type: Key,
      request: TranscriptWriteOperations[Key]["input"],
      assertWriteOwner?: () => void,
    ): Promise<TranscriptWriteOperations[Key]["output"]> {
      const input = { ...request, readOnly };
      const assertWriteCurrent = () => {
        assertCurrent();
        assertWriteOwner?.();
      };
      return runAurotroneStateWorkerOperation(
        context,
        (scope) => scope.execute<Key>({ type, input }),
        {
          assertCurrent: assertWriteCurrent,
          createAdmission: createSqliteWorkerWriteAdmission(assertWriteCurrent, [
            context.admission.databasePath,
          ]),
        },
      );
    },
  };
}

export type TranscriptStoreOperation = ReturnType<typeof createTranscriptStoreOperation>;
