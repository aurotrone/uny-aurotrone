import { createHash } from "node:crypto";
import { vi } from "vitest";
import * as tmpDir from "../../infra/tmp-aurotrone-dir.js";
import { createDeferredCore } from "../../shared/deferred.js";
import { openAurotroneStateDatabase } from "../../state/aurotrone-state-db.js";
import * as stateContext from "../../state/aurotrone-state-worker-context.js";
import * as stateWorker from "../../state/aurotrone-state-worker-store.js";

const captureStateContext = stateContext.captureAurotroneStateWorkerContext;

export function stateDatabase(databasePath: string) {
  return openAurotroneStateDatabase({ path: databasePath }).db;
}

export function uploadExists(databasePath: string, uploadId: string): boolean {
  return Boolean(
    stateDatabase(databasePath)
      .prepare("SELECT 1 AS found FROM skill_uploads WHERE upload_id = ?")
      .get(uploadId),
  );
}

export function chunkCount(databasePath: string, uploadId: string): number {
  const row = stateDatabase(databasePath)
    .prepare("SELECT count(*) AS count FROM skill_upload_chunks WHERE upload_id = ?")
    .get(uploadId);
  return (row as { count: number }).count;
}

export function installLeaseCount(databasePath: string, uploadId: string): number {
  return (
    stateDatabase(databasePath)
      .prepare(
        "SELECT count(*) AS count FROM state_leases WHERE scope = 'skill-upload-install' AND lease_key = ?",
      )
      .get(uploadId) as { count: number }
  ).count;
}

export function sha256(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}

export function useSkillUploadStoreLocation(databasePath: string, tempRootDir: string): void {
  vi.spyOn(stateContext, "captureAurotroneStateWorkerContext").mockImplementation((options) =>
    captureStateContext(options ?? { path: databasePath }),
  );
  vi.spyOn(tmpDir, "resolvePreferredAurotroneTmpDir").mockReturnValue(tempRootDir);
}

function observeSkillUploadOperation(
  type: "skillUploads.expired" | "skillUploads.renew",
): Promise<void> {
  const settled = createDeferredCore();
  const runOperation = stateWorker.runAurotroneStateWorkerOperation;
  vi.spyOn(stateWorker, "runAurotroneStateWorkerOperation").mockImplementation(
    new Proxy(runOperation, {
      apply(target, receiver, [context, operation, options]: Parameters<typeof runOperation>) {
        return Reflect.apply(target, receiver, [
          context,
          (scope: Parameters<typeof operation>[0]) =>
            operation({
              execute: new Proxy(scope.execute, {
                async apply(execute, executeReceiver, args: Parameters<typeof scope.execute>) {
                  let succeeded = false;
                  try {
                    const result = await Reflect.apply(execute, executeReceiver, args);
                    succeeded = true;
                    return result;
                  } finally {
                    if ((succeeded || type === "skillUploads.renew") && args[0].type === type) {
                      settled.resolve();
                    }
                  }
                },
              }),
            }),
          options,
        ]);
      },
    }),
  );
  return settled.promise;
}

export function observeExpiredUploadInventory(): Promise<void> {
  return observeSkillUploadOperation("skillUploads.expired");
}

export function observeSkillUploadRenewal(): Promise<void> {
  return observeSkillUploadOperation("skillUploads.renew");
}
