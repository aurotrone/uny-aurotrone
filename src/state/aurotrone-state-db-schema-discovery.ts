import { existsSync } from "node:fs";
import { isPostgresSqlConnection } from "../infra/sql-connection.js";
import { openSqliteReadOnlyDatabase } from "../infra/sqlite-snapshot-source.js";
import { hasUpdateDoctorMigrationCapture } from "../infra/update-doctor-migration-context.js";
import type {
  AurotroneStateDatabaseOptions,
  AurotroneStateDatabaseSchemaMigration,
} from "./aurotrone-state-db-contract.js";
import { isStatePostgres } from "./aurotrone-state-db-engine.js";
import {
  withExistingAurotroneStateDatabaseArtifactPreservingReadOnly,
  withExistingAurotroneStateDatabaseArtifactPreservingReadOnlyAsync,
} from "./aurotrone-state-db-readonly.js";
import { detectAurotroneStateDatabaseSchemaMigrationsFromDatabase } from "./aurotrone-state-db-schema-repair.js";
import { resolveDatabasePath } from "./aurotrone-state-db.paths.js";

export async function detectAurotroneStateDatabaseSchemaMigrationsAsync(
  options: AurotroneStateDatabaseOptions = {},
): Promise<AurotroneStateDatabaseSchemaMigration[]> {
  const pathname = resolveDatabasePath(options);
  return (
    (await withExistingAurotroneStateDatabaseArtifactPreservingReadOnlyAsync(
      ({ db }) =>
        isPostgresSqlConnection(db)
          ? []
          : detectAurotroneStateDatabaseSchemaMigrationsFromDatabase(db, pathname),
      { ...options, path: pathname },
    )) ?? []
  );
}

export function detectAurotroneStateDatabaseSchemaMigrations(
  options: AurotroneStateDatabaseOptions = {},
  behavior: { artifactPreservingReadOnly?: boolean } = {},
): AurotroneStateDatabaseSchemaMigration[] {
  const pathname = resolveDatabasePath(options);
  if (!existsSync(pathname)) {
    return [];
  }
  if (
    isStatePostgres() ||
    behavior.artifactPreservingReadOnly ||
    hasUpdateDoctorMigrationCapture()
  ) {
    return (
      withExistingAurotroneStateDatabaseArtifactPreservingReadOnly(
        ({ db }) => {
          if (isPostgresSqlConnection(db)) {
            return [];
          }
          return detectAurotroneStateDatabaseSchemaMigrationsFromDatabase(db, pathname);
        },
        { ...options, path: pathname },
      ) ?? []
    );
  }
  const db = openSqliteReadOnlyDatabase(pathname, { readOnly: true });
  try {
    return detectAurotroneStateDatabaseSchemaMigrationsFromDatabase(db, pathname);
  } finally {
    db.close();
  }
}
