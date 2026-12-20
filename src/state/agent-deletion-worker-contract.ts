import type { PersistedTemplateInstall } from "../templates/provenance-types.js";
import type { AurotroneStateLeaseIdentity } from "./aurotrone-state-lease.types.js";

export type AgentDeletionWorkerPredicate = {
  agentId: string;
  operationId: string;
  expectedTemplateInstall?: PersistedTemplateInstall | null;
};

export type AgentDeletionWorkerGuard = {
  lease: AurotroneStateLeaseIdentity;
  predicate: AgentDeletionWorkerPredicate;
};
