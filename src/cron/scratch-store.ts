import { createHash } from "node:crypto";
import {
  openAurotroneStateDatabase,
  type AurotroneStateDatabaseOptions,
} from "../state/aurotrone-state-db.js";
import { captureAurotroneStateWorkerContext } from "../state/aurotrone-state-worker-context.js";
import type { AurotroneStateWorkerContext } from "../state/aurotrone-state-worker-context.types.js";
import { captureCronMutationCommit } from "./mutation-completion.js";
import {
  assertCronJobScratchContent,
  type CronJobScratchState,
  type CronJobScratchWriteResult,
} from "./scratch-contract.js";
import { readScratchStateFromDatabase } from "./scratch-read.kernel.js";
import { runCronRuntimeMutation } from "./service/runtime-mutation.js";
import { resolveCronStoreKeyInDatabase } from "./store/paths.js";

export function readCronJobScratchState(
  storePath: string,
  jobId: string,
  options: AurotroneStateDatabaseOptions = {},
): CronJobScratchState {
  const { db } = openAurotroneStateDatabase(options);
  return readScratchStateFromDatabase(
    db,
    resolveCronStoreKeyInDatabase(db, storePath, options.env),
    jobId,
  );
}

type CronScratchWriteParams = {
  jobId: string;
  content: string | null;
  expectedRevision?: number;
  sourceSha256?: string;
  nowMs?: number;
  options?: Pick<AurotroneStateDatabaseOptions, "path" | "env">;
};

type CronScratchWriteAdmission = {
  context?: AurotroneStateWorkerContext;
  assertCurrent?: () => void;
  expectedConfigRevision?: string;
  createdAtMsFallback?: number;
};

export async function writeCronJobScratchByKey(
  params: CronScratchWriteParams & { storeKey: string },
  admission?: CronScratchWriteAdmission,
): Promise<CronJobScratchWriteResult> {
  if (params.content !== null) {
    assertCronJobScratchContent(params.content);
  }
  const context = admission?.context ?? captureAurotroneStateWorkerContext(params.options);
  const markCommitted = captureCronMutationCommit("cron.scratch.set");
  let result: CronJobScratchWriteResult | undefined;
  await runCronRuntimeMutation({
    context,
    type: "cron.writeScratch",
    input: {
      storeKey: params.storeKey,
      jobId: params.jobId,
      content: params.content,
      expectedRevision: params.expectedRevision,
      sourceSha256: params.sourceSha256,
      nowMs: params.nowMs ?? Date.now(),
      createdAtMsFallback: admission?.createdAtMsFallback,
    },
    assertCurrent: () => admission?.assertCurrent?.(),
    snapshot: { expectedConfigRevision: admission?.expectedConfigRevision },
    publish(outcome) {
      result = outcome.result;
      if (outcome.written) {
        markCommitted?.();
      }
    },
  });
  if (!result) {
    throw new Error("Cron scratch write has no committed result");
  }
  return result;
}

export function hashCronScratchSource(content: string): string {
  return createHash("sha256").update(content, "utf8").digest("hex");
}
