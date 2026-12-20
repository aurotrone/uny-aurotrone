import { executeExistingAurotroneStateRead } from "../state/aurotrone-state-db-readonly.js";
import { captureAurotroneStateWorkerContext } from "../state/aurotrone-state-worker-context.js";

export type AsyncDebugProxyCaptureReader = {
  getSessionEvents(sessionId: string, limit?: number): Promise<Array<Record<string, unknown>>>;
  readBlob(blobId: string): Promise<string | null>;
};

export function createDebugProxyCaptureReaderAsync(params: {
  env: NodeJS.ProcessEnv;
}): AsyncDebugProxyCaptureReader {
  const context = captureAurotroneStateWorkerContext({ env: params.env });
  return {
    async getSessionEvents(sessionId, limit) {
      const result = await executeExistingAurotroneStateRead(
        { env: context.environment, path: context.admission.databasePath },
        { type: "capture.readOnlyEvents", sessionId, limit },
        { context },
      );
      context.admission.assertCurrent();
      return result?.events ?? [];
    },
    async readBlob(blobId) {
      const result = await executeExistingAurotroneStateRead(
        { env: context.environment, path: context.admission.databasePath },
        { type: "capture.readOnlyBlob", blobId },
        { context },
      );
      context.admission.assertCurrent();
      return result?.blob ?? null;
    },
  };
}
