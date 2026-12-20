import { withEngineStoreAdmission } from "../../infra/database-engine/admission-scope.js";
import { normalizeMainKey } from "../../routing/session-key.js";
import {
  AUROTRONE_AGENT_SCHEMA_VERSION,
  type AurotroneAgentDatabaseOptions,
} from "../../state/aurotrone-agent-db-contract.js";
import { withAurotroneAgentDatabaseReadOnly } from "../../state/aurotrone-agent-db-readonly.js";
import { readAgentDatabaseSchemaVersion } from "../../state/aurotrone-agent-db-schema-read.js";
import { readStoredCanonicalSessionMainKey } from "./session-canonical-key.js";

export function isCanonicalSqliteSessionMainKeyCurrent(
  options: AurotroneAgentDatabaseOptions,
  mainKey: string | undefined,
): boolean {
  const canonicalMainKey = normalizeMainKey(mainKey);
  const result = withEngineStoreAdmission(() =>
    withAurotroneAgentDatabaseReadOnly((database) => {
      if (readAgentDatabaseSchemaVersion(database.db) !== AUROTRONE_AGENT_SCHEMA_VERSION) {
        return false;
      }
      return readStoredCanonicalSessionMainKey(database, database.agentId) === canonicalMainKey;
    }, options),
  );
  return result.found && result.value;
}
