import { mkdtempSync, realpathSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { closeAuthProfileReadPool } from "../agents/auth-profiles/sqlite-read-pool.js";
import { memorySessionActorOwners } from "../config/sessions/session-actor-memory-owner.js";
import { waitForSessionTranscriptIndexReconcilesInStateDir } from "../config/sessions/session-transcript-reconcile.js";
import { clearSessionStoreCacheForTest } from "../config/sessions/store-writer-state.js";
import { drainSessionStoreWriterQueuesForTest } from "../config/sessions/store-writer-state.test-support.js";
import { drainFileLockStateForTest } from "../infra/file-lock.js";
import { isPathInside } from "../infra/path-guards.js";
import {
  captureSqliteDatabaseAdmissions,
  retireSqliteDatabaseAdmissionForPath,
} from "../infra/sqlite-database-admission.js";
import { resolveDatabasePathKey } from "../infra/sqlite-worker-identity.js";
import {
  closeAurotroneAgentDatabasesAsync,
  closeAurotroneAgentDatabasesForTest,
} from "../state/aurotrone-agent-db-lifecycle.js";
import { closeAurotroneStateDatabaseByPathAsync } from "../state/aurotrone-state-db.js";
import { resolveAurotroneStateSqlitePath } from "../state/aurotrone-state-db.paths.js";
import { closeStateDatabaseForTest } from "./database-cleanup.js";

export async function drainSessionStateForTest(
  options: { stateDir?: string; rootPath?: string } = {},
): Promise<void> {
  await drainSessionStoreWriterQueuesForTest();
  if (options.stateDir) {
    await waitForSessionTranscriptIndexReconcilesInStateDir(options.rootPath ?? options.stateDir);
    await drainSessionStoreWriterQueuesForTest();
  }
  await drainFileLockStateForTest();
  clearSessionStoreCacheForTest();
}

export async function cleanupSessionStateForTest(
  options: { stateDir?: string; rootPath?: string } = {},
): Promise<void> {
  await drainSessionStateForTest(options);
  if (!options.stateDir) {
    return;
  }
  const rootPath = options.rootPath ?? options.stateDir;
  for (const owner of memorySessionActorOwners.list()) {
    if (isPathInside(rootPath, owner.path)) {
      memorySessionActorOwners.closeDatabase(owner);
    }
  }
  closeAuthProfileReadPool({ kind: "root", rootPath });
  await closeAurotroneAgentDatabasesAsync(rootPath);
  closeAurotroneAgentDatabasesForTest(rootPath);
  await closeAurotroneStateDatabaseByPathAsync(
    resolveAurotroneStateSqlitePath({ ...process.env, AUROTRONE_STATE_DIR: options.stateDir }),
  );
  const admittedRoot = resolveDatabasePathKey(rootPath);
  for (const { location } of captureSqliteDatabaseAdmissions()) {
    if (isPathInside(admittedRoot, location)) {
      retireSqliteDatabaseAdmissionForPath(location);
    }
  }
}

export function useSessionStoreTempDirs(
  registerCleanup: (cleanup: () => Promise<void>) => unknown,
  prefix: string,
): { make(): string } {
  let root: string | undefined;
  registerCleanup(async () => {
    if (!root) {
      return;
    }
    const currentRoot = root;
    root = undefined;
    await closeAurotroneAgentDatabasesAsync(currentRoot);
    closeAurotroneAgentDatabasesForTest(currentRoot);
    await closeStateDatabaseForTest();
    await fs.rm(currentRoot, { recursive: true, force: true });
  });
  return {
    make() {
      // aurotrone-temp-dir: allow suite-owned session stores require one drain before removal
      root ??= mkdtempSync(path.join(realpathSync.native(os.tmpdir()), prefix));
      // aurotrone-temp-dir: allow isolated cases share the suite's database teardown
      return mkdtempSync(path.join(root, "case-"));
    },
  };
}
