import { createDeferredCore } from "../../shared/deferred.js";
import { assertAgentDatabaseAdmitted } from "../../state/agent-database-admission.js";
import { retainAgentDatabase } from "../../state/aurotrone-agent-db-borrower.js";
import { isAurotroneAgentDatabasePathCurrent } from "../../state/aurotrone-agent-db-identity.js";
import { agentDatabaseLifecycle } from "../../state/aurotrone-agent-db-lifecycle.js";
import { registerAurotroneAgentDatabaseAsyncResource } from "../../state/aurotrone-agent-db-resources.js";
import type { AurotroneAgentDatabase } from "../../state/aurotrone-agent-db.js";
import { getAurotroneDatabaseMaintenanceScope } from "../../state/aurotrone-state-db-async-lifecycle.js";
import {
  captureAurotroneStateDatabaseReadAdmission,
  registerAurotroneStateDatabaseAsyncResource,
} from "../../state/aurotrone-state-db-cache.js";
import { resolveAurotroneStateSqlitePath } from "../../state/aurotrone-state-db.paths.js";
import type { SessionEntryCommitContext } from "./session-accessor.types.js";

export async function withNativeSessionCommitContext<T>(
  database: AurotroneAgentDatabase,
  env: NodeJS.ProcessEnv,
  commit: (source?: SessionEntryCommitContext) => T,
  afterCommitted?: (context: SessionEntryCommitContext) => Promise<void>,
): Promise<T> {
  if (!afterCommitted) {
    return commit();
  }
  if (database.db.isTransaction) {
    throw new Error("Session commit follow-up requires an outer transaction");
  }
  const capturedEnv = Object.freeze({ ...env });
  const state = captureAurotroneStateDatabaseReadAdmission(
    resolveAurotroneStateSqlitePath(capturedEnv),
  );
  const maintenance = getAurotroneDatabaseMaintenanceScope();
  const completion = createDeferredCore();
  let active = true;
  const revoke = () => {
    active = false;
  };
  const context: SessionEntryCommitContext = {
    env: capturedEnv,
    assertCurrent() {
      if (
        !active ||
        agentDatabaseLifecycle.databases.get(database.path) !== database ||
        !isAurotroneAgentDatabasePathCurrent(database)
      ) {
        throw new Error("Session commit owner is no longer current");
      }
      if (agentDatabaseLifecycle.failures.has(database.path)) {
        throw agentDatabaseLifecycle.failures.get(database.path);
      }
      state.assertCurrent();
      maintenance?.assertAdmission();
      assertAgentDatabaseAdmitted(database.agentId, { env: capturedEnv });
    },
  };
  context.assertCurrent();
  const release = retainAgentDatabase(database.db);
  let unregisterAgent: (() => void) | undefined;
  let unregisterState: (() => void) | undefined;
  try {
    unregisterAgent = registerAurotroneAgentDatabaseAsyncResource({
      agentId: database.agentId,
      path: database.path,
      revoke,
      close: () => completion.promise,
    });
    unregisterState = registerAurotroneStateDatabaseAsyncResource({
      admission: state,
      close: async () => {
        revoke();
        await completion.promise;
      },
    });
    const result = commit(context);
    await afterCommitted(context);
    return result;
  } finally {
    revoke();
    release();
    completion.resolve();
    unregisterAgent?.();
    unregisterState?.();
  }
}
