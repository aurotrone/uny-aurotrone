import type { EngineConnection } from "../../infra/sql-connection.js";
import {
  readConfigMachineState,
  readConfigMachineStateRowInDatabase,
} from "../../state/config-machine-state.js";
import { executeExistingAurotroneStateRead } from "../../state/aurotrone-state-db-readonly.js";

export function readCronStoreStatePathInDatabase(db: EngineConnection): string | undefined {
  const row = readConfigMachineStateRowInDatabase(db, "cron.store");
  const value: unknown = row ? JSON.parse(row.value_json) : undefined;
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

export function readCronStoreStatePath(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const value = readConfigMachineState<unknown>("cron.store", { env });
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

export async function readCronStoreStatePathAsync(
  env: NodeJS.ProcessEnv = process.env,
): Promise<string | undefined> {
  const result = await executeExistingAurotroneStateRead({ env }, { type: "cron.store" });
  if (!result) {
    return undefined;
  }
  const value: unknown = result.row ? JSON.parse(result.row.value_json) : undefined;
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}
