import { stat } from "node:fs/promises";
import { cloneEnvWithPlatformSemantics } from "../config/config-env-vars.js";
import { createSessionWorkerExecutionSource } from "../config/sessions/session-worker-execution-source.js";
import { resolveStateDir } from "../config/state-dir.js";
import { runtimeProcessEntrypoints } from "../infra/runtime-process-entrypoints.js";
import { resolveRuntimeWorkerUrl } from "../infra/runtime-worker-url.js";
import { getArtifactPreservingSqliteRead } from "../infra/sqlite-snapshot-source.js";
import {
  assertDatabaseFileIdentity,
  readDatabasePathIdentity,
} from "../infra/sqlite-worker-identity.js";
import type { SqliteWorkerStore } from "../infra/sqlite-worker-store.js";
import type { AurotroneAgentDatabaseOptions } from "../state/aurotrone-agent-db-contract.js";
import { registerAurotroneAgentDatabaseAsyncResource } from "../state/aurotrone-agent-db-resources.js";
import { captureAurotroneAgentDatabaseExecutionAsync } from "../state/aurotrone-agent-execution.js";
import {
  openAurotroneAgentSqliteWorkerStore,
  type AurotroneAgentSqliteWorkerStore,
} from "../state/aurotrone-agent-worker-store.js";
import { runAurotroneAgentWorkerWrite } from "../state/aurotrone-agent-write-admission.js";
import { resolveAurotroneStateSqlitePath } from "../state/aurotrone-state-db.paths.js";
import { captureAurotroneStateReadContext } from "../state/aurotrone-state-worker-context.js";
import {
  resolveAuthProfileDatabaseOwnerId,
  resolveAuthProfileDatabasePath,
} from "./auth-profiles/sqlite.js";
import { readPluginModelCatalogsInWorker } from "./plugin-model-catalog-read.js";
import type { PersistedPluginModelCatalog } from "./plugin-model-catalog-read.types.js";
import type { PluginModelCatalogCredentialOperations } from "./plugin-model-catalog.worker.js";

export async function withPluginModelCatalogWorker<T>(
  options: AurotroneAgentDatabaseOptions,
  prepare: boolean,
  operation: (
    scope: Pick<SqliteWorkerStore<PluginModelCatalogCredentialOperations>, "execute">,
  ) => Promise<T>,
): Promise<T> {
  const execution = await captureAurotroneAgentDatabaseExecutionAsync(options);
  let worker: AurotroneAgentSqliteWorkerStore<PluginModelCatalogCredentialOperations> | undefined;
  try {
    if (prepare) {
      await runAurotroneAgentWorkerWrite(options, () =>
        execution.prepare(
          createSessionWorkerExecutionSource(
            () => execution.assertCurrent(),
            "Catalog database preparation authority expired",
          ),
        ),
      );
    }
    worker = await openAurotroneAgentSqliteWorkerStore<PluginModelCatalogCredentialOperations>(
      options,
      { execution },
      {
        moduleUrl: resolveRuntimeWorkerUrl(runtimeProcessEntrypoints.pluginModelCatalogCredentials),
        input: undefined,
      },
    );
    return await worker.run(operation, () => execution.assertCurrent());
  } finally {
    try {
      await worker?.close();
    } finally {
      await execution.release();
    }
  }
}

export async function loadPersistedPluginModelCatalogs(
  agentDir: string,
  pluginIds?: readonly string[],
  environment: NodeJS.ProcessEnv = process.env,
): Promise<PersistedPluginModelCatalog[]> {
  if (pluginIds?.length === 0) {
    return [];
  }
  const env = cloneEnvWithPlatformSemantics(environment);
  const options = {
    agentId: resolveAuthProfileDatabaseOwnerId(agentDir),
    path: resolveAuthProfileDatabasePath(agentDir),
    env,
  };
  const root = captureAurotroneStateReadContext(resolveAurotroneStateSqlitePath(env));
  const controller = new AbortController();
  let reading: Promise<PersistedPluginModelCatalog[]> | undefined;
  const revoke = () => controller.abort(new Error("Plugin catalog read owner was revoked"));
  const close = async () => {
    revoke();
    await reading?.catch(() => undefined);
  };
  const assertCurrent = () => {
    controller.signal.throwIfAborted();
    root.admission.assertCurrent();
    root.maintenanceScope?.assertAdmission();
  };
  const unregisterAgent = registerAurotroneAgentDatabaseAsyncResource({ ...options, revoke, close });
  try {
    reading = (async () => {
      const identity = await readDatabasePathIdentity(options.path);
      assertCurrent();
      if (!identity.key.startsWith("file:")) {
        return [];
      }
      const inspection = getArtifactPreservingSqliteRead(options.path);
      const catalogs = await readPluginModelCatalogsInWorker(
        {
          ...options,
          path: inspection?.canonicalPath ?? options.path,
          expectedIdentity: inspection,
          env: { ...env, AUROTRONE_STATE_DIR: resolveStateDir(env) },
          pluginIds: pluginIds && [...pluginIds],
        },
        controller.signal,
      );
      assertDatabaseFileIdentity(await stat(options.path, { bigint: true }), identity);
      assertCurrent();
      return catalogs;
    })();
    return await reading;
  } finally {
    unregisterAgent();
  }
}
