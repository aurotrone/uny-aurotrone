export type { Generated, Selectable } from "kysely";
export { runQueuedStoreWrite, type StoreWriterQueue } from "../shared/store-writer-queue.js";
export { hasSqliteWorkerOutcomeUnknown } from "../infra/sqlite-worker-contract.js";
export { isSqliteSnapshotCapacityError } from "../infra/sqlite-snapshot-capacity-error.js";
export {
  openSqliteWorkerStore,
  runSqliteWorkerStoreOperation,
  runSqliteWorkerStoreWrite,
  SqliteWorkerError,
  type SqliteWorkerBackend,
  type SqliteWorkerCommand,
  type SqliteWorkerOperations,
  type SqliteWorkerStore,
} from "../infra/sqlite-worker-store.js";
export { requestSqliteWorkerOperationAdmission } from "../infra/sqlite-worker-operation-admission.js";
export {
  readSqliteDatabaseScopedWriteTokenForPath,
  readSqliteDatabaseWriteTokenForPath,
  retireSqliteDatabaseAdmissionForPath,
} from "../infra/sqlite-database-admission.js";
export {
  openAurotroneAgentSqliteWorkerStore,
  openAurotroneAgentSqliteWorkerStoreV2,
  type AurotroneAgentSqliteWorkerStore,
  type AurotroneAgentSqliteWorkerAuthorityV2,
  type AurotroneAgentSqliteWorkerStoreV2,
} from "../state/aurotrone-agent-worker-store.js";

export {
  ensureAurotroneAgentDatabaseSchema,
  resolveAurotroneAgentSqlitePath,
} from "../state/aurotrone-agent-db.js";
export { withAurotroneAgentDatabaseReadOnly } from "../state/aurotrone-agent-db-readonly.js";
export { withFreshAurotroneAgentDatabaseReadOnly } from "../state/aurotrone-agent-db-readonly-open.js";
export { readAurotroneAgentDatabaseIdentity } from "../state/aurotrone-agent-db-identity.js";
export {
  captureAurotroneAgentDatabaseExecution,
  supportsAurotroneAgentDatabaseExecution,
} from "../state/aurotrone-agent-execution.js";
export type { AurotroneAgentDatabaseExecution } from "../state/aurotrone-agent-execution-contract.js";
export { assertAurotroneAgentDatabaseForMaintenance } from "../state/aurotrone-agent-db-maintenance.js";
export { ensureAurotroneAgentStandingIntentsSchema } from "../state/aurotrone-agent-standing-intents-schema.js";
export {
  compileSqliteQueryBindings,
  enableNodeSqliteKyselyStatementCache,
  sqliteStringSet,
} from "../infra/kysely-sync.js";
export { resolveExistingSqliteFileUri } from "../infra/node-sqlite.js";
export { withSqliteReadOnlyInspection } from "../infra/sqlite-maintenance-inspection.js";
export {
  prepareSqliteReadOnlyLocation,
  prepareSqliteReadOnlyLocationSync,
  startSqliteReadOnlyLocationAsync,
} from "../infra/sqlite-snapshot-source.js";
export { assertTransactionUsable } from "../infra/sqlite-transaction.js";
export {
  borrowAurotroneAgentDatabase,
  executeSqliteQuerySync,
  executeSqliteQueryTakeFirstSync,
  getNodeSqliteKysely,
  iterateSqliteQuerySync,
  openNodeSqliteDatabase,
  openAurotroneAgentDatabase,
  prepareSqliteQuerySync,
  runAurotroneAgentWriteAdmission,
  runSqliteImmediateTransaction,
  runSqliteImmediateTransactionSync,
  withAurotroneAgentDatabaseAsync,
  withAurotroneAgentDatabaseWrite,
} from "./sqlite-runtime-legacy.js";
export { tableExists } from "../state/aurotrone-state-db-schema-helpers.js";
