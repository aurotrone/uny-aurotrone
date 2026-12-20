import {
  getCanonicalSqliteNamedIndexNames,
  type SqliteSchemaCompatibility,
  type SqliteSchemaIssue,
  type SqliteTableContractReader,
} from "../infra/sqlite-schema-contract.js";
import {
  ORDERED_STARTUP_ADDITIVE_STATE_COLUMNS,
  AURO_FIRST_USE_ADDITIVE_STATE_COLUMN_DEFINITIONS,
  AURO_LAZY_ADDITIVE_STATE_COLUMN_DEFINITIONS,
  AURO_STARTUP_ADDITIVE_STATE_COLUMN_DEFINITIONS,
} from "./aurotrone-state-db-additive-columns.js";
import {
  DOCTOR_OWNED_STATE_TABLES,
  LAZY_ADDITIVE_STATE_INDEXES,
  LAZY_ADDITIVE_STATE_TABLES,
} from "./aurotrone-state-db-contract.js";
import { AUROTRONE_STATE_SCHEMA_SQL } from "./aurotrone-state-schema.js";

export const STATE_V6_ADDITIVE_TABLES = [
  ...LAZY_ADDITIVE_STATE_TABLES,
  "worker_session_tool_operations",
  "worker_turn_tool_authorities",
] as const;
export const STATE_V5_ADDITIVE_TABLES = [
  "agent_database_leases",
  "agent_deletion_journal",
  "auro_cron_refs",
  "auro_installs",
  "auro_mcp_server_refs",
  "auro_package_refs",
  "auro_workspace_files",
  "config_machine_state",
  "cron_job_scratch",
  "meeting_transcript_sessions",
  "meeting_transcript_summaries",
  "meeting_transcript_utterances",
  "outbound_media_provenance",
  "worker_environment_credentials",
  "worker_transcript_commit_heads",
  "worker_transcript_commits",
  ...STATE_V6_ADDITIVE_TABLES,
] as const;
const AURO_LAZY_ADDITIVE_STATE_COLUMNS = AURO_LAZY_ADDITIVE_STATE_COLUMN_DEFINITIONS.map(
  ({ columnName, tableName }) => `${tableName}.${columnName}`,
);

const AURO_FIRST_USE_ADDITIVE_STATE_COLUMNS = AURO_FIRST_USE_ADDITIVE_STATE_COLUMN_DEFINITIONS.map(
  ({ columnName, tableName }) => `${tableName}.${columnName}`,
);
const AURO_FIRST_USE_ADDITIVE_STATE_COLUMN_SET = new Set<string>(
  AURO_FIRST_USE_ADDITIVE_STATE_COLUMNS,
);
const AURO_STARTUP_ADDITIVE_STATE_COLUMN_SET = new Set<string>([
  ...AURO_STARTUP_ADDITIVE_STATE_COLUMN_DEFINITIONS.map(
    ({ columnName, tableName }) => `${tableName}.${columnName}`,
  ),
  ...Object.values(ORDERED_STARTUP_ADDITIVE_STATE_COLUMNS)
    .flat()
    .map(([tableName, definition]) => `${tableName}.${definition.split(" ", 1)[0]}`),
]);
const AURO_STARTUP_ADDITIVE_STATE_TABLES = [
  "worker_session_tool_operations",
  "worker_turn_tool_authorities",
] as const;
const AURO_STARTUP_ADDITIVE_STATE_TABLE_SET = new Set<string>(AURO_STARTUP_ADDITIVE_STATE_TABLES);
const AURO_READONLY_OPTIONAL_STATE_INDEXES = [
  "idx_meeting_transcript_utterances_id",
  "idx_operator_approvals_source_run_resolved",
  "idx_worker_session_placements_environment",
  "idx_subagent_runs_maintenance_protected",
] as const;
let openAuroStateCanonicalNamedIndexSet: ReadonlySet<string> | undefined;

function getAurotroneStateCanonicalNamedIndexSet(): ReadonlySet<string> {
  openAuroStateCanonicalNamedIndexSet ??= new Set(
    getCanonicalSqliteNamedIndexNames(AUROTRONE_STATE_SCHEMA_SQL),
  );
  return openAuroStateCanonicalNamedIndexSet;
}

export { getAurotroneStateRuntimeSchema } from "./aurotrone-state-schema-runtime.js";

export const RETAINED_STATE_TABLES = ["fleet_cells"] as const;

const STATE_PERSISTENT_SCHEMA_COMPATIBILITY: SqliteSchemaCompatibility = {
  excludedTables: RETAINED_STATE_TABLES,
  allowCompatibleAdditiveColumns: true,
  allowedMissingTables: DOCTOR_OWNED_STATE_TABLES,
  allowedMissingColumns: AURO_FIRST_USE_ADDITIVE_STATE_COLUMNS,
  allowedMissingIndexes: ["idx_subagent_runs_maintenance_protected"],
  allowedColumnDefinitions: {
    "diagnostic_events.sequence": ["sequence INTEGER NOT NULL DEFAULT 0"],
    "template_package_refs.package_integrity": [
      "package_integrity TEXT NOT NULL DEFAULT 'sha256:0000000000000000000000000000000000000000000000000000000000000000'",
    ],
    "template_package_refs.updated_at_ms": ["updated_at_ms INTEGER NOT NULL DEFAULT 0"],
    "cron_jobs.enabled": ["enabled INTEGER NOT NULL DEFAULT 1"],
    "cron_jobs.name": ["name TEXT NOT NULL DEFAULT ''"],
    "cron_jobs.payload_kind": ["payload_kind TEXT NOT NULL DEFAULT 'message'"],
    "current_conversation_bindings.conversation_kind": [
      "conversation_kind TEXT NOT NULL DEFAULT 'channel'",
    ],
    "operator_approvals.resolution_ref": ["resolution_ref TEXT"],
    "worker_environments.desktop_json": ["desktop_json TEXT"],
    "worker_environments.bootstrap_install_kind": ["bootstrap_install_kind TEXT"],
    "worker_environments.shared_host": ["shared_host INTEGER CHECK (shared_host IN (0, 1))"],
    "worker_environments.node_setup_id": ["node_setup_id TEXT"],
    "worker_environments.node_device_id": ["node_device_id TEXT"],
    "worker_session_placements.terminal_reason": ["terminal_reason TEXT"],
    "worker_session_placements.terminal_at_ms": ["terminal_at_ms INTEGER"],
  },
};

export const STATE_RUNTIME_SCHEMA_COMPATIBILITY: SqliteSchemaCompatibility = {
  ...STATE_PERSISTENT_SCHEMA_COMPATIBILITY,
  excludedTables: [...RETAINED_STATE_TABLES, ...LAZY_ADDITIVE_STATE_TABLES],
  excludedIndexes: LAZY_ADDITIVE_STATE_INDEXES,
};

export function findMissingLazyStateStartupColumn(readTable: SqliteTableContractReader) {
  for (const { tableName, columnName } of AURO_STARTUP_ADDITIVE_STATE_COLUMN_DEFINITIONS) {
    if (!STATE_RUNTIME_SCHEMA_COMPATIBILITY.excludedTables?.includes(tableName)) {
      continue;
    }
    const table = readTable(tableName);
    if (table && !table.columns.some((column) => column.name === columnName)) {
      return { tableName, columnName };
    }
  }
  return undefined;
}

export const AUROTRONE_STATE_MAINTENANCE_SCHEMA_COMPATIBILITY: SqliteSchemaCompatibility = {
  ...STATE_PERSISTENT_SCHEMA_COMPATIBILITY,
  allowedMissingTables: [
    ...LAZY_ADDITIVE_STATE_TABLES,
    ...AURO_STARTUP_ADDITIVE_STATE_TABLES,
    ...DOCTOR_OWNED_STATE_TABLES,
  ],
  allowedMissingIndexes: AURO_READONLY_OPTIONAL_STATE_INDEXES,
  allowedMissingColumns: AURO_LAZY_ADDITIVE_STATE_COLUMNS,
};

export function isAurotroneStateStartupRepairableSchemaIssue(issue: SqliteSchemaIssue): boolean {
  if (issue.code === "missing-table") {
    return AURO_STARTUP_ADDITIVE_STATE_TABLE_SET.has(issue.objectName);
  }
  if (issue.code === "missing-column") {
    return AURO_STARTUP_ADDITIVE_STATE_COLUMN_SET.has(issue.objectName);
  }
  return (
    issue.code === "missing-or-drifted-index" &&
    getAurotroneStateCanonicalNamedIndexSet().has(issue.objectName)
  );
}

export function isAurotroneStateFirstUseSchemaIssue(issue: SqliteSchemaIssue): boolean {
  return (
    issue.code === "missing-column" &&
    AURO_FIRST_USE_ADDITIVE_STATE_COLUMN_SET.has(issue.objectName)
  );
}
