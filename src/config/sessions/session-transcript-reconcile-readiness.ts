import { createAbortError } from "../../infra/abort-signal.js";
import { withAurotroneAgentDatabaseReadOnly } from "../../state/aurotrone-agent-db-readonly.js";
import { isAgentDatabaseClosing } from "../../state/aurotrone-agent-db-resources.js";
import {
  resolveAurotroneAgentSqlitePath,
  type AurotroneAgentDatabaseOptions,
} from "../../state/aurotrone-agent-db.js";
import {
  captureAurotroneAgentDatabaseExecutionAsync,
  supportsAurotroneAgentDatabaseExecution,
} from "../../state/aurotrone-agent-execution.js";
import { sessionTranscriptIndexNeedsReconcile } from "./session-transcript-index.js";
import { sessionStoreLane } from "./session-transcript-worker-resources.js";
import { withSessionHistoryWorkerDatabase } from "./session-transcript-worker-runtime.js";

export type SessionTranscriptReconcileParams = AurotroneAgentDatabaseOptions & {
  preferredSessionId?: string;
  assertCurrent?: () => void;
  signal?: AbortSignal;
};

export type PreparedReconcileParams = SessionTranscriptReconcileParams & {
  env: NodeJS.ProcessEnv;
};
export function prepareReconcileParams(
  params: SessionTranscriptReconcileParams,
): PreparedReconcileParams {
  const path = resolveAurotroneAgentSqlitePath(params);
  return {
    ...params,
    path,
    env: { ...(params.env ?? process.env) },
  };
}

export async function readSessionTranscriptProjectionStatus(
  databaseOptions: PreparedReconcileParams,
  sessionId: string,
  abortSignal?: AbortSignal,
): Promise<boolean> {
  if (supportsAurotroneAgentDatabaseExecution(databaseOptions)) {
    const closing = isAgentDatabaseClosing({
      agentId: databaseOptions.agentId,
      path: resolveAurotroneAgentSqlitePath(databaseOptions),
    });
    if (closing) {
      if (abortSignal?.aborted) {
        throw createAbortError("Operation aborted", { cause: abortSignal.reason });
      }
      return false;
    }
    const execution = await captureAurotroneAgentDatabaseExecutionAsync(databaseOptions);
    try {
      execution.assertCurrent();
      return await withSessionHistoryWorkerDatabase(
        databaseOptions,
        (owner) => owner.readProjectionStatus({ env: databaseOptions.env, sessionId }, abortSignal),
        sessionStoreLane,
      );
    } finally {
      await execution.release();
    }
  }
  const pending = withAurotroneAgentDatabaseReadOnly(
    ({ db }) => sessionTranscriptIndexNeedsReconcile(db, sessionId),
    databaseOptions,
  );
  return pending.found && pending.value;
}
