import { fileURLToPath } from "node:url";

export const AUROTRONE_AGENT_SCHEMA_SQL = process
  .getBuiltinModule("node:fs")
  .readFileSync(fileURLToPath(new URL("./aurotrone-agent-schema.sql", import.meta.url)), "utf8");
