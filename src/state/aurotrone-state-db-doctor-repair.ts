import { existsSync } from "node:fs";
import {
  withStateDatabaseSchemaMaintenance,
  withStateDatabaseSchemaMaintenanceAsync,
} from "../infra/state-database-maintenance.js";
import { openAuroStateDatabaseCache } from "./aurotrone-state-db-cache.js";
import type { AurotroneStateDatabaseOptions } from "./aurotrone-state-db-contract.js";
import { repairStateSchema, repairStateSchemaAsync } from "./aurotrone-state-db-repair.js";
import { assertAurotroneStateSchemaRepairAllowed } from "./aurotrone-state-db-schema-policy.js";
import { resolveDatabasePath } from "./aurotrone-state-db.paths.js";

type DoctorRepairScope = "doctor" | "indexes" | "readability" | "version";
type DoctorRepairOptions = AurotroneStateDatabaseOptions & { integrityCheck?: "quick" | "full" };

function resolveDoctorRepairTarget(options: DoctorRepairOptions, scope: DoctorRepairScope) {
  const env = options.env ?? process.env;
  const pathname = resolveDatabasePath(options);
  assertAurotroneStateSchemaRepairAllowed(pathname);
  if (!existsSync(pathname)) {
    return undefined;
  }
  if (scope === "readability") {
    openAuroStateDatabaseCache.assertAurotroneStateDatabaseFreshOpenAllowedAtPath(pathname, env);
  }
  return { pathname, env };
}

export function repairDoctorStateSchema(options: DoctorRepairOptions, scope: DoctorRepairScope) {
  const target = resolveDoctorRepairTarget(options, scope);
  return target
    ? withStateDatabaseSchemaMaintenance({ databasePath: target.pathname }, () =>
        repairStateSchema(target.pathname, target.env, scope, options.integrityCheck),
      )
    : { changes: [], warnings: [] };
}

export async function repairDoctorStateSchemaAsync(
  options: DoctorRepairOptions,
  scope: DoctorRepairScope,
): Promise<{ changes: string[]; warnings: string[]; failure?: unknown }> {
  const target = resolveDoctorRepairTarget(options, scope);
  return target
    ? withStateDatabaseSchemaMaintenanceAsync({ databasePath: target.pathname }, () =>
        repairStateSchemaAsync(target.pathname, target.env, scope, options.integrityCheck),
      )
    : { changes: [], warnings: [] };
}
