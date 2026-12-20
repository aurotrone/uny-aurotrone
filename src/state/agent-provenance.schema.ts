import { createAurotroneStateSchemaEnsurer } from "./aurotrone-state-feature-schema-ensure.js";

export const ensureAgentProvenanceSchema = createAurotroneStateSchemaEnsurer({
  table: "agent_provenance",
  operationLabel: "agent-provenance.schema.ensure",
});
