import fs from "node:fs/promises";
import path from "node:path";
import { normalizeOptionalString } from "@aurotrone/normalization-core/string-coerce";
import {
  listLegacyRegistryWorktreesForMigration,
  listRegistryWorktreesForMigration,
} from "../agents/worktrees/registry.js";
import { resolveConfiguredAgentDatabaseTargets } from "../config/sessions/targets.js";
import type { AurotroneConfig } from "../config/types.aurotrone.js";
import { inspectAurotroneRegisteredAgentDatabases } from "../state/aurotrone-agent-db-registry.js";
import { withArtifactPreservingStateReads } from "../state/aurotrone-state-db-readonly.js";
import { resolveAurotroneStateSqlitePath } from "../state/aurotrone-state-db.paths.js";
import { ignoreMissingPath } from "./errno.js";
import { safeStatSync } from "./path-guards.js";
import {
  prepareAgentDatabaseMigrationDiscovery,
  type PreparedAgentDatabaseMigrationDiscovery,
} from "./state-migrations.media-persistence-targets.js";
import type { LegacyStateDetection } from "./state-migrations.types.js";

export function resolveConcreteBindingAccountId(value: unknown): string | undefined {
  const accountId = normalizeOptionalString(value);
  return accountId && accountId !== "*" ? accountId : undefined;
}

export async function prepareDoctorAgentDatabaseDiscovery(
  cfg: AurotroneConfig,
  env: NodeJS.ProcessEnv,
  artifactPreservingReadOnly = false,
): Promise<PreparedAgentDatabaseMigrationDiscovery> {
  const registeredAgentDatabases = await inspectAurotroneRegisteredAgentDatabases({
    env,
    includeIncompatibleSchemaVersions: true,
  });
  const prepare = () =>
    prepareAgentDatabaseMigrationDiscovery({
      env,
      registeredAgentDatabases,
      configuredAgentDatabaseTargets: resolveConfiguredAgentDatabaseTargets(cfg, {
        env,
        registeredDatabases: registeredAgentDatabases,
      }),
    });
  return artifactPreservingReadOnly ? withArtifactPreservingStateReads(prepare) : prepare();
}

export async function detectManagedWorktreeStateMigration(params: {
  env: NodeJS.ProcessEnv;
  stateDir: string;
  doctorOnlyStateMigrations?: boolean;
  artifactPreservingReadOnly?: boolean;
}): Promise<LegacyStateDetection["worktrees"]> {
  const rawRoot = path.join(params.stateDir, "worktrees");
  const stateEnv = { ...params.env, AUROTRONE_STATE_DIR: params.stateDir };
  const databaseExists = safeStatSync(resolveAurotroneStateSqlitePath(stateEnv))?.isFile() === true;
  const legacyIds =
    params.doctorOnlyStateMigrations === true && databaseExists
      ? listLegacyRegistryWorktreesForMigration(stateEnv, {
          artifactPreservingReadOnly: params.artifactPreservingReadOnly,
        }).map((worktree) => worktree.id)
      : [];
  const hasLegacy = legacyIds.length > 0;
  let canonicalRoot: string;
  try {
    canonicalRoot = await fs.realpath(rawRoot);
  } catch (error) {
    ignoreMissingPath(error);
    try {
      canonicalRoot = path.join(await fs.realpath(params.stateDir), "worktrees");
    } catch (stateDirError) {
      ignoreMissingPath(stateDirError);
      return { hasLegacy, legacyIds, pathRewrites: [] };
    }
  }
  if (rawRoot === canonicalRoot || !databaseExists) {
    return { hasLegacy, legacyIds, pathRewrites: [] };
  }
  const pathRewrites = listRegistryWorktreesForMigration(stateEnv, {
    artifactPreservingReadOnly: params.artifactPreservingReadOnly,
  }).flatMap((row) => {
    const fromPath = path.join(rawRoot, row.repoFingerprint, row.name);
    return row.path === fromPath
      ? [
          {
            id: row.id,
            fromPath,
            toPath: path.join(canonicalRoot, row.repoFingerprint, row.name),
          },
        ]
      : [];
  });
  return { hasLegacy, legacyIds, pathRewrites };
}
