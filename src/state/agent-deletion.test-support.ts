import fs from "node:fs";
import path from "node:path";
import { afterEach, vi } from "vitest";
import { useAutoCleanupTempDirTracker } from "../../test/helpers/temp-dir.js";
import {
  withAgentDeletion,
  type AgentDeletionOperation,
} from "../agents/agent-lifecycle-registry.js";
import { closeAuthProfileReadPool } from "../agents/auth-profiles/sqlite-read-pool.js";
import { purgeAgentSessionStoreEntries } from "../config/sessions/cleanup-service.js";
import { loadSessionEntryReadOnly } from "../config/sessions/session-accessor.js";
import { replaceSessionEntrySync } from "../config/sessions/session-accessor.sqlite-entry.js";
import { purgeDeletedAgentSessionEntries } from "../config/sessions/session-agent-purge.js";
import type { AurotroneConfig } from "../config/types.aurotrone.js";
import { beginAgentDeletionJournal } from "../test-utils/agent-deletion-journal.js";
import { withEnvAsync } from "../test-utils/env.js";
import { assertNoAurotroneAgentDatabaseLeases } from "./aurotrone-agent-db-lease.js";
import { registerAurotroneAgentDatabaseAsyncResource } from "./aurotrone-agent-db-resources.js";
import {
  closeAurotroneAgentDatabaseByPath,
  closeAurotroneAgentDatabasesAsync,
  closeAurotroneAgentDatabasesForTest,
  openAurotroneAgentDatabase,
} from "./aurotrone-agent-db.js";
import { captureAurotroneAgentDatabaseExecution } from "./aurotrone-agent-execution.js";
import {
  closeAurotroneStateDatabaseAsync,
  closeAurotroneStateDatabaseForTest,
} from "./aurotrone-state-db.js";

export function useAgentDeletionFixture() {
  const dirs = useAutoCleanupTempDirTracker((cleanup) =>
    afterEach(async () => {
      vi.restoreAllMocks();
      await closeAurotroneAgentDatabasesAsync();
      closeAuthProfileReadPool();
      closeAurotroneAgentDatabasesForTest();
      await closeAurotroneStateDatabaseAsync();
      closeAurotroneStateDatabaseForTest();
      cleanup();
    }),
  );
  return ({ shared = false, retained = false } = {}) => {
    const root = fs.realpathSync(dirs.make("agent-delete-cleanup-"));
    const env = { AUROTRONE_STATE_DIR: root };
    const options = { agentId: "worker", env };
    const database = openAurotroneAgentDatabase({
      ...options,
      ...(shared ? { agentId: "kept", path: path.join(root, "shared.sqlite") } : {}),
    });
    const target = { agentId: shared ? "kept" : "worker", path: database.path };
    const scope = {
      ...options,
      ...(shared ? { storePath: target.path } : {}),
      sessionKey: "agent:worker:main",
    };
    const write = (sessionId: string) =>
      replaceSessionEntrySync(scope, { sessionId, updatedAt: 1 });
    if (shared) {
      for (const agentId of ["worker", "kept"]) {
        replaceSessionEntrySync(
          { agentId, env, storePath: target.path, sessionKey: `agent:${agentId}:main` },
          { sessionId: agentId, updatedAt: Date.now() },
        );
      }
    } else {
      write("before");
    }
    if (!retained) {
      closeAurotroneAgentDatabaseByPath(database.path);
    }
    const entry = {
      agentId: "worker",
      agentDir: path.join(root, "agents/worker/agent"),
      workspaceDir: path.join(root, shared ? "workspace-worker" : "workspace"),
      sessionsDir: path.join(root, "agents/worker/sessions"),
    };
    const cfg = {
      agents: { entries: { worker: {}, kept: {} } },
      ...(shared ? { session: { store: target.path } } : {}),
    };
    const purgeStore = (
      deletion: Pick<AgentDeletionOperation, "runDatabaseCleanup">,
      config: AurotroneConfig = cfg,
    ) =>
      withEnvAsync(env, () =>
        purgeAgentSessionStoreEntries(config, "worker", {
          runDatabaseCleanup: deletion.runDatabaseCleanup,
        }),
      );
    return {
      root,
      env,
      options,
      target,
      entry,
      cfg,
      scope,
      write,
      purgeStore,
      open: () => openAurotroneAgentDatabase(options),
      resource: (close = async () => {}) =>
        registerAurotroneAgentDatabaseAsyncResource({ ...target, revoke: () => {}, close }),
      read: () => loadSessionEntryReadOnly(scope)?.sessionId,
      assertDrained: () => assertNoAurotroneAgentDatabaseLeases("worker", { env }),
      replaceJournal: () =>
        beginAgentDeletionJournal(
          { ...entry, operationId: "replacement", deleteFiles: true },
          { env },
        ),
      purge: (store = target) =>
        purgeDeletedAgentSessionEntries({
          cfg: { ...cfg, session: { store: store.path, maintenance: { mode: "warn" } } },
          agentId: "worker",
          storeAgentId: store.agentId,
          storePath: store.path,
          env,
        }),
      withDeletion: <T>(run: (deletion: AgentDeletionOperation) => Promise<T>) =>
        withAgentDeletion("worker", async (begin) => run(await begin(entry)), { env }),
      async retain() {
        await closeAurotroneAgentDatabasesAsync();
        const retainedTarget = { ...target, env };
        return {
          target: retainedTarget,
          retained: captureAurotroneAgentDatabaseExecution(retainedTarget),
        };
      },
      sharedStore() {
        const sharedOptions = {
          ...options,
          agentId: "kept",
          path: path.join(root, "shared.sqlite"),
        };
        const sharedDatabase = openAurotroneAgentDatabase(sharedOptions);
        const workerScope = {
          ...options,
          storePath: sharedDatabase.path,
          sessionKey: "agent:worker:shared",
        };
        const keptScope = { ...workerScope, agentId: "kept", sessionKey: "agent:kept:shared" };
        replaceSessionEntrySync(workerScope, { sessionId: "remove", updatedAt: Date.now() });
        replaceSessionEntrySync(keptScope, { sessionId: "keep", updatedAt: Date.now() });
        const sharedConfig = { ...cfg, session: { store: sharedDatabase.path } };
        return {
          sharedOptions,
          shared: sharedDatabase,
          workerScope,
          keptScope,
          purge: (deletion: Pick<AgentDeletionOperation, "runDatabaseCleanup">) =>
            purgeStore(deletion, sharedConfig),
        };
      },
    };
  };
}
