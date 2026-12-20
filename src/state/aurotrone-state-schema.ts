import { fileURLToPath } from "node:url";

export const AUROTRONE_STATE_SCHEMA_SQL = process
  .getBuiltinModule("node:fs")
  .readFileSync(fileURLToPath(new URL("./aurotrone-state-schema.sql", import.meta.url)), "utf8");
