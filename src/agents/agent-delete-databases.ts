import path from "node:path";
import { memorySessionActorOwners } from "../config/sessions/session-actor-memory-owner.js";
import type { AurotroneConfig } from "../config/types.aurotrone.js";
import { isPathInside } from "../infra/path-guards.js";
import { resolveSqliteDatabaseFilePaths } from "../infra/sqlite-files.js";
import {
  runSqliteReadOnlyOperation,
  withSqliteReadOnlyWorkerScope,
} from "../infra/sqlite-readonly-worker.js";
import { normalizeAgentId } from "../routing/session-key.js";
import { assertNoAgentDatabaseLeasesAsync } from "../state/agent-deletion-journal.js";
import type { AurotroneRegisteredAgentDatabase } from "../state/aurotrone-agent-db-contract.js";
import { prepareAurotroneAgentDatabaseRegistrySnapshotRead } from "../state/aurotrone-agent-db-registry-listing.js";
import {
  closeAurotroneAgentDatabaseByPathAsync,
  resolveIncognitoAurotroneAgentSqlitePath,
  resolveAurotroneAgentSqlitePath,
} from "../state/aurotrone-agent-db.js";
import type { AurotroneStateDatabaseOptions } from "../state/aurotrone-state-db-contract.js";
import { executeExistingAurotroneStateRead } from "../state/aurotrone-state-db-readonly.js";
import { captureAurotroneStateReadWorkerContext } from "../state/aurotrone-state-worker-context.js";
import { trajectoryFilesForDeletion } from "../trajectory/runtime-log.js";
import { findOverlappingWorkspaceAgentIds } from "./agent-delete-safety.js";
import { assertAgentSessionStoreDeletionBlocker } from "./agent-delete-session-store-safety.js";
import {
  assertAgentSessionStoreDeletionTargetsCurrent,
  prepareAgentSessionStoreDeletionSafety,
} from "./agent-delete-session-store-safety.targets.js";
import {
  isPathOwnedByAnotherRegisteredAgent,
  normalizeAgentDirRegistryPath,
  registerResolvedAgentDir,
  resolveRegisteredAgentIdForDir,
  unregisterResolvedAgentDir,
} from "./agent-dir-registry.js";
import type { AgentDeletionOperation } from "./agent-lifecycle-registry.js";
import { listAgentIds, resolveAgentDir } from "./agent-scope.js";
import { closeAuthProfileReadPool } from "./auth-profiles/sqlite-read-pool.js";

export { AgentSharedStoreOwnerError } from "./agent-delete-session-store-safety.js";

function resolveAgentDeleteRuntimeDirs(
  agentId: string,
  agentDir: string,
  registeredDatabases: readonly AurotroneRegisteredAgentDatabase[],
): string[] {
  const normalizedId = normalizeAgentId(agentId);
  return [
    agentDir,
    ...registeredDatabases
      .filter((entry) => normalizeAgentId(entry.agentId) === normalizedId)
      .map((entry) => path.dirname(entry.path)),
  ];
}

function resolveAgentDeleteDatabasePaths(
  agentId: string,
  agentDir: string,
  registeredPaths: readonly string[],
  env?: NodeJS.ProcessEnv,
): Set<string> {
  return new Set([
    resolveAurotroneAgentSqlitePath({ agentId, env }),
    resolveAurotroneAgentSqlitePath({
      agentId,
      env,
      path: path.join(agentDir, "aurotrone-agent.sqlite"),
    }),
    ...registeredPaths,
  ]);
}

export async function drainAgentDeleteDatabaseWork(
  deletion: AgentDeletionOperation,
  options: AurotroneStateDatabaseOptions = {},
): Promise<void> {
  const { retireSessionHistoryWorkerDatabases } =
    await import("../config/sessions/session-transcript-worker-resources.js");
  const { agentId, agentDir, databasePaths } = deletion.entry;
  await deletion.assertCurrentAsync();
  await retireSessionHistoryWorkerDatabases({
    agentId,
    paths: [
      ...resolveAgentDeleteDatabasePaths(agentId, agentDir, databasePaths, options.env),
      resolveIncognitoAurotroneAgentSqlitePath({ agentId, env: options.env }),
    ],
  });
  await deletion.assertCurrentAsync();
}

export async function retireAgentDeleteRuntime(
  deletion: Pick<AgentDeletionOperation, "entry" | "assertCurrentAsync">,
  agentDirs: readonly string[],
): Promise<void> {
  const agentId = deletion.entry.agentId;
  const { retirePreparedModelRuntimeAgent } = await import("./prepared-model-runtime.js");
  await deletion.assertCurrentAsync();
  await retirePreparedModelRuntimeAgent({ agentId, agentDirs });
  await deletion.assertCurrentAsync();
}

export async function finishAgentDeleteDatabases(params: {
  deletion: AgentDeletionOperation;
  agentDir: string;
  deleteFiles: boolean;
  complete: boolean;
}): Promise<void> {
  const { deletion, agentDir, deleteFiles, complete } = params;
  await deletion.assertCurrentAsync();
  if (!complete) {
    return;
  }
  const agentId = deletion.entry.agentId;
  unregisterResolvedAgentDir({ agentId, agentDir });
  await deletion.finish({ unregisterDatabases: deleteFiles });
}

export async function readAgentDeleteDatabaseRegistry(options: AurotroneStateDatabaseOptions = {}) {
  const read = await prepareAurotroneAgentDatabaseRegistrySnapshotRead({
    ...options,
    includeIncompatibleSchemaVersions: true,
    fresh: true,
  }).read();
  read.assertCurrent();
  if (read.result.status !== "available") {
    throw new Error("Aurotrone agent database registry is unavailable during deletion.");
  }
  return read.result.entries;
}

export async function readRegisteredAgentDatabasePaths(agentId: string): Promise<string[]> {
  return (await readAgentDeleteDatabaseRegistry())
    .filter((entry) => normalizeAgentId(entry.agentId) === agentId)
    .map((entry) => entry.path);
}

export function prepareJournaledAgentDirOwnership(
  cfg: AurotroneConfig,
  agentId: string,
  agentDir: string,
): void {
  for (const configuredAgentId of listAgentIds(cfg)) {
    resolveAgentDir(cfg, configuredAgentId);
  }
  const registeredOwner = resolveRegisteredAgentIdForDir(agentDir);
  if (registeredOwner !== undefined) {
    return;
  }
  registerResolvedAgentDir({ agentId, agentDir });
}

export async function assertAgentSessionStoreDeletionSafe(
  cfg: AurotroneConfig,
  agentId: string,
  options: AurotroneStateDatabaseOptions = {},
): Promise<void> {
  if (!cfg.session?.store?.trim()) {
    return;
  }
  const input = prepareAgentSessionStoreDeletionSafety(cfg, agentId, options.env ?? process.env);
  const context = captureAurotroneStateReadWorkerContext({
    path: options.database?.path ?? options.path,
    env: input.env,
  });
  const reply = await executeExistingAurotroneStateRead(
    { path: context.admission.databasePath, env: context.environment },
    {
      type: "agentDeletion.sessionStoreBlocker",
      input: {
        ...input,
        databasePath: context.admission.databasePath,
        env: context.environment,
      },
    },
    { context, current: true },
  );
  context.admission.assertCurrent();
  assertAgentSessionStoreDeletionTargetsCurrent(input.targets);
  let blocker = reply?.blocker;
  if (!reply) {
    const anchor = input.targets.candidates.find(({ identity }) =>
      identity.key.startsWith("file:"),
    );
    if (anchor) {
      const result = await withSqliteReadOnlyWorkerScope(() =>
        runSqliteReadOnlyOperation(
          anchor.identity.canonicalPath,
          { type: "agentRetirement.sessionStoreBlocker", input },
          { source: "canonical", expectedIdentity: anchor.identity.key, env: input.env },
        ),
      );
      context.admission.assertCurrent();
      assertAgentSessionStoreDeletionTargetsCurrent(input.targets);
      blocker = result.blocker;
    }
  }
  assertAgentSessionStoreDeletionBlocker(input.agentId, blocker);
}

export function resolveSurvivingDatabaseFilePaths(
  registeredDatabases: readonly AurotroneRegisteredAgentDatabase[],
  agentId: string,
  env?: NodeJS.ProcessEnv,
): string[] {
  return [
    ...new Set(
      registeredDatabases
        .filter((entry) => normalizeAgentId(entry.agentId) !== agentId)
        .flatMap((entry) => resolveSqliteDatabaseFilePaths(entry.path))
        .map((pathname) => normalizeAgentDirRegistryPath(pathname, env)),
    ),
  ];
}

export function isPathOwnedBySurvivingAgent(
  cfg: AurotroneConfig,
  agentId: string,
  pathname: string,
  survivingDatabaseFilePaths: readonly string[] = [],
  env?: NodeJS.ProcessEnv,
): boolean {
  const canonicalPath = normalizeAgentDirRegistryPath(pathname, env);
  return (
    isPathOwnedByAnotherRegisteredAgent({ agentId, pathname, env }) ||
    findOverlappingWorkspaceAgentIds(cfg, agentId, pathname, env).length > 0 ||
    survivingDatabaseFilePaths.some(
      (databasePath) =>
        databasePath === canonicalPath ||
        isPathInside(databasePath, canonicalPath) ||
        isPathInside(canonicalPath, databasePath),
    )
  );
}

export async function prepareAgentDeleteDatabases(
  cfg: AurotroneConfig,
  agentId: string,
  agentDir: string,
  options: AurotroneStateDatabaseOptions = {},
  deletion?: AgentDeletionOperation,
) {
  const registeredDatabases = await readAgentDeleteDatabaseRegistry(options);
  const survivingDatabaseFilePaths = resolveSurvivingDatabaseFilePaths(
    registeredDatabases,
    agentId,
    options.env,
  );
  const registeredDatabasePaths = resolveAgentDeleteDatabasePaths(
    agentId,
    agentDir,
    registeredDatabases
      .filter((entry) => normalizeAgentId(entry.agentId) === agentId)
      .map((entry) => entry.path),
    options.env,
  );
  for (const databasePath of registeredDatabasePaths) {
    if (deletion) {
      await deletion.assertCurrentAsync();
    }
    await closeAurotroneAgentDatabaseByPathAsync(databasePath, agentId);
  }
  if (deletion) {
    await deletion.assertCurrentAsync();
  }
  memorySessionActorOwners.closeDatabase({
    agentId,
    path: resolveIncognitoAurotroneAgentSqlitePath({ agentId, env: options.env }),
  });
  const databasePaths = [...registeredDatabasePaths].filter((pathname) =>
    resolveSqliteDatabaseFilePaths(pathname).every(
      (filePath) =>
        !isPathOwnedBySurvivingAgent(
          cfg,
          agentId,
          filePath,
          survivingDatabaseFilePaths,
          options.env,
        ),
    ),
  );
  if (deletion) {
    await deletion.assertCurrentAsync();
  }
  for (const databasePath of databasePaths) {
    closeAuthProfileReadPool({ kind: "database", databasePath });
  }
  if (deletion) {
    await deletion.runWithWorker((scope, guard) =>
      scope.execute({ type: "agentDeletion.assertNoDatabaseLeases", input: { guard } }),
    );
  } else {
    await assertNoAgentDatabaseLeasesAsync(agentId, options);
  }
  const fileGroups = databasePaths.map(resolveSqliteDatabaseFilePaths);
  const relocatedFileGroups = fileGroups.filter((fileGroup) => {
    const relative = path.relative(agentDir, fileGroup[0] ?? agentDir);
    return relative.startsWith("..") || path.isAbsolute(relative);
  });
  if (deletion?.entry.deleteFiles && relocatedFileGroups.length) {
    const logs: string[] = [];
    for (const [databasePath] of relocatedFileGroups) {
      if (databasePath) {
        for (const file of await trajectoryFilesForDeletion(databasePath)) {
          logs.push(file);
        }
      }
    }
    if (logs.length) {
      await deletion.fenceDatabasePaths([...deletion.entry.databasePaths, ...logs]);
    }
  }
  return {
    agentDirs: resolveAgentDeleteRuntimeDirs(agentId, agentDir, registeredDatabases),
    registrationPaths: [...registeredDatabasePaths],
    readerPaths: databasePaths,
    fileGroups,
    relocatedFileGroups,
  };
}
