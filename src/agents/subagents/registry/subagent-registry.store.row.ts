import type { Selectable } from "kysely";
import type { DB as AurotroneStateKyselyDatabase } from "../../../state/aurotrone-state-db.generated.js";

export type SubagentRunSqliteRow = Selectable<AurotroneStateKyselyDatabase["subagent_runs"]>;
export type SubagentRunSqliteWriteRow = Omit<SubagentRunSqliteRow, "maintenance_protected"> & {
  maintenance_protected?: number | null;
};
