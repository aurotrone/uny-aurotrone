import { rowToSubagentRunRecord } from "../../src/agents/subagents/registry/subagent-registry.store.codec.js";
import type { SubagentRunRecord } from "../../src/agents/subagents/registry/subagent-registry.types.js";
import { executeSqliteQuerySync, getNodeSqliteKysely } from "../../src/infra/kysely-sync.js";
import { withAurotroneStateDatabaseReadOnly } from "../../src/state/aurotrone-state-db-readonly.js";
import type { DB } from "../../src/state/aurotrone-state-db.generated.js";

export function readQaSubagentRuns(env: NodeJS.ProcessEnv): SubagentRunRecord[] {
  return withAurotroneStateDatabaseReadOnly(
    ({ db }) => {
      const rows = executeSqliteQuerySync(
        db,
        getNodeSqliteKysely<Pick<DB, "subagent_runs">>(db)
          .selectFrom("subagent_runs")
          .selectAll()
          .orderBy("created_at"),
      ).rows;
      return rows.flatMap((row) => {
        const run = rowToSubagentRunRecord(row);
        return run ? [run] : [];
      });
    },
    { env },
  );
}
