import path from "node:path";
import type { AurotroneStateDatabaseSchemaMigration } from "aurotrone/plugin-sdk/doctor-repair-runtime";
import type { PluginDoctorStateMigration } from "aurotrone/plugin-sdk/runtime-doctor-migrations";
import { describeRetiredMatrixState, RETIRED_MATRIX_STATE_FILENAMES } from "./retired-state.js";
import { resolveMatrixSqliteStateEnv } from "./sqlite-state.js";
import { walkMatrixStateFiles } from "./state-layout-walk.js";

const STATE_DATABASE_FILENAME = "aurotrone.sqlite";

async function collectMatrixAccountStateRoots(stateDir: string): Promise<string[]> {
  const { entries, failedDirs } = await walkMatrixStateFiles(
    stateDir,
    (name, depth) =>
      (depth === 5 && name === STATE_DATABASE_FILENAME) ||
      ((depth === 0 || depth === 2 || depth === 4) && RETIRED_MATRIX_STATE_FILENAMES.has(name)),
    [2, 4],
  );
  if (failedDirs.length > 0) {
    throw failedDirs[0]!.error;
  }
  const retired = entries.filter((entry) => path.basename(entry.path) !== STATE_DATABASE_FILENAME);
  if (retired.length > 0) {
    throw new Error(retired.map((entry) => describeRetiredMatrixState(entry.path)).join("\n"));
  }
  return entries.map((entry) => path.dirname(path.dirname(entry.path))).toSorted();
}

function describeMatrixAccountStateMigration(
  storageRootDir: string,
  migration: AurotroneStateDatabaseSchemaMigration,
): string {
  return `Matrix account SQLite schema migration (${migration.kind}): ${storageRootDir}`;
}

export const matrixAccountStateSchemaMigration: PluginDoctorStateMigration = {
  id: "matrix-account-sqlite-schema",
  label: "Matrix account SQLite schemas",
  async detectLegacyState(params) {
    const preview: string[] = [];
    for (const storageRootDir of await collectMatrixAccountStateRoots(params.stateDir)) {
      const { detectAurotroneStateDatabaseSchemaMigrations } =
        await import("aurotrone/plugin-sdk/doctor-repair-runtime");
      const env = resolveMatrixSqliteStateEnv({ env: params.env, stateDir: storageRootDir });
      preview.push(
        ...detectAurotroneStateDatabaseSchemaMigrations({ env }).map((migration) =>
          describeMatrixAccountStateMigration(storageRootDir, migration),
        ),
      );
    }
    return preview.length > 0 ? { preview } : null;
  },
  async migrateLegacyState(params) {
    const changes: string[] = [];
    const warnings: string[] = [];
    for (const storageRootDir of await collectMatrixAccountStateRoots(params.stateDir)) {
      const { detectAurotroneStateDatabaseSchemaMigrations, repairAurotroneStateDatabaseSchema } =
        await import("aurotrone/plugin-sdk/doctor-repair-runtime");
      const env = resolveMatrixSqliteStateEnv({ env: params.env, stateDir: storageRootDir });
      if (detectAurotroneStateDatabaseSchemaMigrations({ env }).length === 0) {
        continue;
      }
      const repaired = repairAurotroneStateDatabaseSchema({ env });
      changes.push(
        ...repaired.changes.map((change) => `Matrix account SQLite ${storageRootDir}: ${change}`),
      );
      warnings.push(
        ...repaired.warnings.map(
          (warning) => `Matrix account SQLite ${storageRootDir}: ${warning}`,
        ),
      );
    }
    return { changes, warnings };
  },
};
