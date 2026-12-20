import { expect, it } from "vitest";
import { AUROTRONE_AGENT_SCHEMA_SQL } from "./aurotrone-agent-schema.js";

it("keeps the retired goal operations table in the agent schema", () => {
  expect(AUROTRONE_AGENT_SCHEMA_SQL).toContain(
    "CREATE TABLE IF NOT EXISTS session_goal_operations (",
  );
});
