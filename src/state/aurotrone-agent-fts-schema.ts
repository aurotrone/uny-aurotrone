import { getSqliteMemorySearchFtsSchemas } from "../infra/database-engine/sqlite-memory-search-fragments.js";
import { AUROTRONE_AGENT_SCHEMA_SQL } from "./aurotrone-agent-schema.js";

export const AGENT_FTS_SCHEMAS = [AUROTRONE_AGENT_SCHEMA_SQL, ...getSqliteMemorySearchFtsSchemas()];
