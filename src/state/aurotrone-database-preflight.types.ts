import type { AurotroneConfig } from "../config/types.aurotrone.js";
import type { SqliteSchemaIssue } from "../infra/sqlite-schema-contract.js";
import type { PreparedAgentDatabaseMigrationDiscovery } from "../infra/state-migrations.media-persistence-targets.js";
import type { AgentDatabaseAdmissionRefusal } from "./agent-database-admission.js";
import type { AurotroneSchemaVersions } from "./aurotrone-schema-versions.js";
import type { AurotroneStateSchemaReadAdmission } from "./aurotrone-state-db-contract.js";
import type { AurotroneExternalStateOwnership } from "./aurotrone-state-ownership.js";

export type AgentDatabasePreflightStats = {
  schemaProcessCount: number;
  schemaInspectionCount: number;
  schemaSnapshotCount: number;
  statePreflightMs?: number;
  agentPreflightMs?: number;
};

export type IncompatibleAurotroneDatabase = {
  kind: "agent" | "state";
  path: string;
  agentId?: string;
  foundVersion: number;
  supportedVersion: number;
  writerAppVersion?: string;
  readerFloor?: number;
};

export type IndeterminateAurotroneDatabase = {
  kind: "agent" | "state";
  path: string;
  reason: string;
  agentId?: string;
};

export type DeferredStateSchemaPublication = {
  kind: "state";
  path: string;
  foundVersion: number;
  contentVersion: number;
  runId?: string;
  publishAfterMs?: number | null;
  message: string;
};

export type AurotroneDatabaseSchemaPreflight = {
  incompatible: IncompatibleAurotroneDatabase[];
  indeterminate: IndeterminateAurotroneDatabase[];
  agentRefusals?: AgentDatabaseAdmissionRefusal[];
  pendingMigrations?: Omit<IncompatibleAurotroneDatabase, "writerAppVersion">[];
  readReadyAgentPaths?: string[];
  deferredSchemaPublications?: DeferredStateSchemaPublication[];
};

export type AurotroneStateSchemaPreflightResult = {
  databasePath: string;
  foundVersion: number | null;
  contentVersion?: number;
  deferredPublication?: DeferredStateSchemaPublication;
  issues: SqliteSchemaIssue[];
  ownership: AurotroneExternalStateOwnership | null;
  reason?: string;
  requiresWrite: boolean;
  schema: "aurotrone.state-schema-preflight.v1";
  status: "exact" | "startup-repairable" | "migration-required" | "incompatible" | "indeterminate";
  targetVersion: number;
};

export type AurotroneAgentSchemaPreflightResult = Omit<
  AurotroneStateSchemaPreflightResult,
  "schema" | "ownership" | "status"
> & {
  schema: "aurotrone.agent-schema-preflight.v1";
  agentId: string;
  status: "exact" | "incompatible" | "indeterminate";
};

export type AurotroneDatabaseSchemaPreflightOperation =
  | "doctor"
  | "gateway-restart"
  | "gateway-startup";

export type StartupStateSchemaReader = () =>
  | ReturnType<
      typeof import("./aurotrone-agent-schema-inspection-worker.js").createAgentSchemaInspectionWorker
    >
  | undefined;

export type AurotroneDatabasePreflightOptions = {
  takeStateSchemaReader?: StartupStateSchemaReader;
  env: NodeJS.ProcessEnv;
  onAgentDatabaseChecked?: (candidates: number) => Promise<void>;
  onAgentDatabaseDiscovery?: (prepared: PreparedAgentDatabaseMigrationDiscovery) => void;
  onAgentInspection?: (stats: AgentDatabasePreflightStats) => void;
  onRegisteredAgentDatabases?: (targets: readonly { agentId: string; path: string }[]) => void;
  scope?: "state";
  inspectStateInPlace?: true;
  preferStateWalRead?: boolean;
  signal?: AbortSignal;
  preserveSourceArtifacts?: boolean;
  skipCorruptAgentStores?: boolean;
  supportedVersions?: AurotroneSchemaVersions;
  verifyCurrentSchemaShape?: boolean;
  requireStartupMigrationReadiness?: boolean;
  reuseStartupSchemaPreparation?: boolean;
  configuredAgentDatabaseTargets?:
    | readonly { agentId: string; path: string }[]
    | ((
        registeredDatabases: readonly { agentId: string; path: string }[],
      ) => readonly { agentId: string; path: string }[]);
  configuredAgentDatabaseCandidatePaths?: readonly string[];
  nativeAgentDatabaseOwners?: ReadonlyMap<string, string | undefined>;
  inspectHeldAgentDatabaseTargets?: readonly { agentId: string; path: string }[];
  agentAdmissionConfig?: AurotroneConfig;
  openStateSchemaReadAdmission?: AurotroneStateSchemaReadAdmission;
};

export type AurotroneDatabaseReadinessOptions = {
  takeStateSchemaReader?: StartupStateSchemaReader;
  env: NodeJS.ProcessEnv;
  onAgentInspection?: (stats: AgentDatabasePreflightStats) => void;
  onRegisteredAgentDatabases?: AurotroneDatabasePreflightOptions["onRegisteredAgentDatabases"];
} & (
  | {
      operation: "doctor";
      configuredAgentDatabaseTargets: readonly { agentId: string; path: string }[];
      config?: AurotroneConfig;
      onDeferredSchemaPublication?: (publication: DeferredStateSchemaPublication) => void;
      onVerified?: (schemas: AurotroneDatabaseSchemaPreflight) => void;
    }
  | { operation: "gateway-restart"; config?: AurotroneConfig }
  | { operation: "gateway-startup"; config: AurotroneConfig }
);
