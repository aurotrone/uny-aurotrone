import type { EngineConnection } from "../infra/sql-connection.js";
import type { AurotroneStateReadCommand } from "../state/aurotrone-state-read.types.js";
import { readTemplateInventoryInDatabase } from "./inventory-read.kernel.js";

type TemplateStateReadCommand = Extract<AurotroneStateReadCommand, { type: "templates.inventory" }>;

export function readTemplateStateCommandInDatabase(
  db: EngineConnection,
  command: TemplateStateReadCommand,
) {
  return { type: command.type, inventory: readTemplateInventoryInDatabase(db) };
}
