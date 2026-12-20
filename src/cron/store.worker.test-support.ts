import fs from "node:fs/promises";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { withArtifactPreservingStateReads } from "../state/aurotrone-state-db-readonly.js";
import { closeAurotroneStateDatabaseByPathAsync } from "../state/aurotrone-state-db.js";
import { resolveAurotroneStateSqlitePath } from "../state/aurotrone-state-db.paths.js";
import { captureAurotroneStateWorkerContext } from "../state/aurotrone-state-worker-context.js";
import {
  withAurotroneTestState,
  type AurotroneTestState,
} from "../test-utils/aurotrone-test-state.js";
import { writeCronJobScratchByKey } from "./scratch-store.js";
import {
  loadCronJobsStoreWithConfigJobs,
  loadCronJobsStoreWithConfigJobsReadOnly,
  saveCronJobsStore,
} from "./store.js";
import { prepareMutableCronStoreKey } from "./store/paths.js";
import type { CronStoreFile } from "./types.js";

type CronScratchTestWriteParams = Omit<
  Parameters<typeof writeCronJobScratchByKey>[0],
  "storeKey"
> & { storePath: string };

export async function writeCronJobScratch(params: CronScratchTestWriteParams) {
  const captured = { ...params };
  const context = captureAurotroneStateWorkerContext(captured.options);
  const storeKey = await prepareMutableCronStoreKey(
    captured.storePath,
    context,
    captured.options?.env,
  );
  return writeCronJobScratchByKey({ ...captured, storeKey }, { context });
}

function cronFixture(state: AurotroneTestState) {
  const storePath = state.statePath("cron", "jobs.json");
  const databasePath = resolveAurotroneStateSqlitePath(state.env);
  const read = () => loadCronJobsStoreWithConfigJobsReadOnly(storePath, state.env);
  return {
    ...state,
    storePath,
    databasePath,
    load: () => loadCronJobsStoreWithConfigJobs(storePath),
    save: (store: CronStoreFile, options?: Parameters<typeof saveCronJobsStore>[2]) =>
      saveCronJobsStore(storePath, store, options),
    read: (preserve = false) => (preserve ? withArtifactPreservingStateReads(read) : read()),
    bytes: () => fs.readFile(databasePath),
    close: () => closeAurotroneStateDatabaseByPathAsync(databasePath),
    async createDatabase(sql = "CREATE TABLE marker(value TEXT)") {
      await fs.mkdir(path.dirname(databasePath), { recursive: true });
      const db = new DatabaseSync(databasePath);
      try {
        db.exec(sql);
      } finally {
        db.close();
      }
    },
  };
}

export function withCronStore<T>(
  label: string,
  run: (state: ReturnType<typeof cronFixture>) => Promise<T>,
  env?: Record<string, string | undefined>,
) {
  return withAurotroneTestState({ label, env }, (state) => run(cronFixture(state)));
}
