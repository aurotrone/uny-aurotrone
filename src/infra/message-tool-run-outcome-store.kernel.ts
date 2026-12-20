import type { Insertable } from "kysely";
import type { DB as AurotroneAgentKyselyDatabase } from "../state/aurotrone-agent-db.generated.js";

export type MessageToolRunOutcomeInsert = Insertable<
  AurotroneAgentKyselyDatabase["message_tool_run_outcomes"]
>;
