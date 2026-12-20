export {
  detectPluginInstallPathIssue,
  formatPluginInstallPathIssue,
} from "../infra/plugin-install-path-warnings.js";
export { removePluginFromConfig } from "../plugins/uninstall-config.js";
export {
  detectAurotroneStateDatabaseSchemaMigrations,
  repairAurotroneStateDatabaseSchema,
} from "../state/aurotrone-state-db.js";
export type { AurotroneStateDatabaseSchemaMigration } from "../state/aurotrone-state-db.js";
export { backupDoctorSqliteRepair } from "../infra/sqlite-index-recovery.js";

export { inspectDoctorModelReferences } from "../commands/doctor/shared/model-reference-inventory.js";
