import type { AurotroneMigrationWitness } from "./aurotrone-migration-witness.schema.js";
import { AUROTRONE_AGENT_SCHEMA_VERSION } from "./aurotrone-schema-versions.js";

export function assertMigrationWitnessRegistryPreserved(
  original: AurotroneMigrationWitness,
  current: AurotroneMigrationWitness,
): void {
  if (!current.registryMigrationBinding) {
    return;
  }
  const originalRows = new Map(
    (original.tables.find((table) => table.name === "agent_databases")?.registryRows ?? []).map(
      (row) => [row.locator, row],
    ),
  );
  const currentRows = current.tables.find(
    (table) => table.name === "agent_databases",
  )?.registryRows;
  if (!currentRows || originalRows.size !== currentRows.length) {
    throw new Error("Missing registry row witnesses");
  }
  for (const row of currentRows) {
    const before = originalRows.get(row.locator);
    if (
      !before ||
      before.store !== row.store ||
      (row.schemaVersion !== AUROTRONE_AGENT_SCHEMA_VERSION && row.sha256 !== before.sha256)
    ) {
      throw new Error("Unrefreshed registry alias changed during migration");
    }
  }
}
