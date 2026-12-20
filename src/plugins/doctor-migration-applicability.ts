import type { AurotroneConfig } from "../config/types.aurotrone.js";
import { selectDatabaseEngine } from "../infra/database-engine/registry.js";
import type { PluginDoctorStateMigration } from "./doctor-contract-module.js";

export function sqliteOnlyMigrationNotice(
  migration: PluginDoctorStateMigration,
  config: AurotroneConfig,
): string | undefined {
  const declaration = migration.sqliteOnly;
  if (
    !declaration ||
    selectDatabaseEngine({ id: declaration.family, postgres: true }, config) !== "postgres"
  ) {
    return undefined;
  }
  return `${migration.label}: legacy SQLite migration not applicable on PostgreSQL; legacy data is migrated before port.${declaration.postgresNote ? ` ${declaration.postgresNote}` : ""}`;
}
