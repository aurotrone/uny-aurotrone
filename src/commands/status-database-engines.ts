import type { AurotroneConfig } from "../config/types.js";
import { formatDatabaseStoreDiagnostic } from "../infra/database-engine/diagnostics-format.js";
import type { DatabaseStoreDiagnostic } from "../infra/database-engine/diagnostics.js";

export type StatusDatabaseEngines = {
  source: "admitted" | "unavailable";
  stores: DatabaseStoreDiagnostic[];
  reason?: string;
};

export async function resolveStatusDatabaseEngines(
  config: AurotroneConfig,
  stores?: DatabaseStoreDiagnostic[],
): Promise<StatusDatabaseEngines> {
  if (stores) {
    return { source: "admitted", stores };
  }
  try {
    const { isImplicitLocalGatewayTarget } = await import("../gateway/call.js");
    if (!(await isImplicitLocalGatewayTarget({ config }))) {
      return {
        source: "unavailable",
        stores: [],
        reason:
          "Physical stores unknown: the selected Gateway has not supplied admitted database facts. Run aurotrone doctor on the Gateway host.",
      };
    }
    const { describeAdmittedDatabaseStores } =
      await import("../infra/database-engine/admitted-diagnostics.js");
    return {
      source: "admitted",
      stores: describeAdmittedDatabaseStores(config),
    };
  } catch {
    return {
      source: "unavailable",
      stores: [],
      reason:
        "Physical stores unknown: admitted facts unavailable. Run aurotrone doctor for recovery steps.",
    };
  }
}

export function buildStatusDatabaseStoreRows(inspection?: StatusDatabaseEngines) {
  if (!inspection) {
    return [];
  }
  return [
    ...inspection.stores.map((store) => ({
      Item: `Database ${store.family}`,
      Value: formatDatabaseStoreDiagnostic(store),
    })),
    ...(inspection.reason ? [{ Item: "Database stores", Value: inspection.reason }] : []),
  ];
}
