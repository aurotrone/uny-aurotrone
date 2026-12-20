import { hasErrnoCode } from "../infra/errno.js";
import { normalizeAgentId } from "../routing/session-key.js";
import {
  readAgentProvenanceBatchInDatabase,
  recordAgentProvenanceInDatabase,
} from "../state/agent-provenance.kernel.js";
import { ensureAgentProvenanceSchema } from "../state/agent-provenance.schema.js";
import type { AgentCreatedVia, AgentProvenance } from "../state/agent-provenance.types.js";
import { withExistingAurotroneStateDatabaseCurrentReadOnly } from "../state/aurotrone-state-db-readonly.js";
import {
  runAurotroneStateWriteTransaction,
  type AurotroneStateDatabaseOptions,
} from "../state/aurotrone-state-db.js";

export function seedAgentProvenance(
  agentId: string,
  provenance: { createdVia: AgentCreatedVia; creatorAgentId?: string },
  options: AurotroneStateDatabaseOptions & { nowMs?: number } = {},
): void {
  ensureAgentProvenanceSchema(options);
  runAurotroneStateWriteTransaction(
    ({ db }) =>
      recordAgentProvenanceInDatabase(db, {
        agentId: normalizeAgentId(agentId),
        createdVia: provenance.createdVia,
        creatorAgentId: provenance.creatorAgentId
          ? normalizeAgentId(provenance.creatorAgentId)
          : null,
        createdAtMs: options.nowMs ?? Date.now(),
      }),
    options,
  );
}

export function readAgentProvenance(
  agentId: string,
  options: AurotroneStateDatabaseOptions = {},
): AgentProvenance | undefined {
  return withExistingAurotroneStateDatabaseCurrentReadOnly(({ db }) => {
    try {
      return readAgentProvenanceBatchInDatabase(db, [agentId])[0];
    } catch (error) {
      if (
        error instanceof Error &&
        hasErrnoCode(error, "ERR_SQLITE_ERROR") &&
        error.message === "no such table: agent_provenance"
      ) {
        return undefined;
      }
      throw error;
    }
  }, options);
}
