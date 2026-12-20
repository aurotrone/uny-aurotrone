import { expect } from "vitest";
import { captureThrown } from "../../test/helpers/capture-thrown.js";
import { captureFreshDoctorMigrationTables } from "../commands/doctor-migration-backup.js";
import { CLIENT_CREDENTIAL_LEGACY_TABLES_SQL } from "../infra/client-credential-schema.js";
import { acquireGatewayStateOwner } from "../infra/gateway-state-owner.js";
import type { EngineConnection } from "../infra/sql-connection.js";
import {
  findSqlCharacter,
  findSqlClosingParenthesis,
  normalizeSqlIdentifier,
  quoteSqliteIdentifier,
  readSqlToken,
  splitSqlList,
} from "../infra/sqlite-schema-sql.js";
import { runWithDoctorMigrationBackup } from "../infra/update-doctor-migration-attribution.js";
import { createAurotroneDatabaseMaintenanceScope } from "./aurotrone-state-db-async-lifecycle.js";
import type { AurotroneStateDatabaseOptions } from "./aurotrone-state-db-contract.js";
import { FIRST_USE_STATE_TABLES } from "./aurotrone-state-db-contract.js";
import { AurotroneStateDatabaseSchemaMigrationRequiredError } from "./aurotrone-state-db-schema-migration-required.js";
import { TEMPLATE_STATE_TABLE_RENAMES } from "./aurotrone-state-db-schema-v36-template-names.js";
import { repairAurotroneStateDatabaseSchema } from "./aurotrone-state-db.js";
import { resolveAurotroneStateSqlitePath } from "./aurotrone-state-db.paths.js";
import { createSqliteSchemaShapeFromSql } from "./sqlite-schema-shape.test-support.js";

export function restorePreTemplateStateIdentifiersForTest(database: EngineConnection): void {
  for (const [previous, current] of TEMPLATE_STATE_TABLE_RENAMES) {
    if (!database.prepare("SELECT 1 FROM sqlite_schema WHERE name = ?").get(current)) {
      continue;
    }
    database.exec(
      `ALTER TABLE ${quoteSqliteIdentifier(current)} RENAME TO ${quoteSqliteIdentifier(previous)};`,
    );
    const columns: readonly (readonly [string, string])[] =
      current === "template_installs"
        ? [
            ["template_name", "auro_name"],
            ["template_version", "auro_version"],
          ]
        : current === "template_package_refs"
          ? [["template_name", "auro_name"]]
          : [];
    for (const [column, oldColumn] of columns) {
      database.exec(
        `ALTER TABLE ${quoteSqliteIdentifier(previous)} RENAME COLUMN ${quoteSqliteIdentifier(column)} TO ${quoteSqliteIdentifier(oldColumn)};`,
      );
    }
  }
  for (const table of [
    ...TEMPLATE_STATE_TABLE_RENAMES.map(([previous]) => previous),
    "agent_provenance",
  ]) {
    const definition = database
      .prepare("SELECT sql FROM sqlite_schema WHERE type = 'table' AND name = ?")
      .get(table)?.sql;
    if (typeof definition !== "string") {
      continue;
    }
    const rewrite: readonly [string, string, string] | undefined =
      table === "auro_package_refs" || table === "auro_mcp_server_refs"
        ? ["origin", "template-introduced", "auro-introduced"]
        : table === "agent_provenance"
          ? ["created_via", "template", "auro"]
          : undefined;
    const renamedColumns =
      table === "auro_installs"
        ? ["auro_name", "auro_version"]
        : table === "auro_package_refs"
          ? ["auro_name"]
          : [];
    const open = findSqlCharacter(definition, "(");
    const close = findSqlClosingParenthesis(definition, open);
    let changed = false;
    const definitions = splitSqlList(definition.slice(open + 1, close)).map((part) => {
      const token = readSqlToken(part, 0);
      if (!token) {
        return part;
      }
      const name = normalizeSqlIdentifier(token.raw);
      let restored = part;
      if (renamedColumns.includes(name) && token.raw !== name) {
        restored = part.slice(0, part.indexOf(token.raw)) + name + part.slice(token.end);
      }
      if (rewrite && name === rewrite[0]) {
        restored = restored.replaceAll(`'${rewrite[1]}'`, `'${rewrite[2]}'`);
      }
      changed ||= restored !== part;
      return restored;
    });
    if (!changed) {
      continue;
    }
    const declaration = `(${definitions.join(",")}${definition.slice(close)}`;
    const objects = database
      .prepare(
        "SELECT sql FROM sqlite_schema WHERE tbl_name = ? AND type IN ('index', 'trigger') AND sql IS NOT NULL",
      )
      .all(table);
    const names = database
      .prepare("SELECT name FROM pragma_table_xinfo(?) WHERE hidden = 0")
      .all(table)
      .map(({ name }) => {
        if (typeof name !== "string") {
          throw new Error("Predecessor fixture column name must be text");
        }
        return name;
      });
    const rowid = /\bWITHOUT\s+ROWID\b/iu.test(definition) ? [] : ["rowid"];
    const projection = [
      ...rowid.map(quoteSqliteIdentifier),
      ...names.map((name) =>
        rewrite && name === rewrite[0]
          ? `CASE ${quoteSqliteIdentifier(name)} WHEN '${rewrite[1]}' THEN '${rewrite[2]}' ELSE ${quoteSqliteIdentifier(name)} END`
          : quoteSqliteIdentifier(name),
      ),
    ];
    const temporary = quoteSqliteIdentifier(`${table}_fixture_pre_template`);
    database.exec(`CREATE TABLE ${temporary} ${declaration};
      INSERT INTO ${temporary} (${[...rowid, ...names].map(quoteSqliteIdentifier).join(", ")})
        SELECT ${projection.join(", ")} FROM ${quoteSqliteIdentifier(table)};
      DROP TABLE ${quoteSqliteIdentifier(table)};
      ALTER TABLE ${temporary} RENAME TO ${quoteSqliteIdentifier(table)};`);
    for (const object of objects) {
      if (typeof object.sql === "string") {
        database.exec(object.sql);
      }
    }
  }
}

export function addPreCutoverClientCredentialTablesForTest(database: EngineConnection): void {
  database.exec(CLIENT_CREDENTIAL_LEGACY_TABLES_SQL);
}

export async function withStateMigrationBackupForTest<T>(
  options: AurotroneStateDatabaseOptions,
  operation: () => T,
): Promise<Awaited<T>> {
  const pathname = options.path ?? resolveAurotroneStateSqlitePath(options.env);
  const lease = acquireGatewayStateOwner({ databasePath: pathname });
  const resources = createAurotroneDatabaseMaintenanceScope({
    schemaMaintenance: true,
    assertOwnerCurrent: lease.assertCurrent,
    assertDatabaseAccess: lease.assertDatabaseAccess,
  });
  try {
    return await resources.run(() =>
      runWithDoctorMigrationBackup(captureFreshDoctorMigrationTables, operation),
    );
  } finally {
    await resources.close();
    lease.release();
  }
}

export function createInitialStateSchemaShape(
  deletionJournal: "present" | "unavailable" = "present",
) {
  const shape = createSqliteSchemaShapeFromSql(
    new URL("./aurotrone-state-schema.sql", import.meta.url),
  );
  for (const tableName of FIRST_USE_STATE_TABLES) {
    delete shape[tableName];
  }
  if (deletionJournal === "unavailable") {
    delete shape.agent_deletion_journal;
  }
  return shape;
}

export async function expectStateSchemaRepair(
  options: NonNullable<Parameters<typeof repairAurotroneStateDatabaseSchema>[0]>,
  changes: unknown[],
  warnings: unknown[] = [],
) {
  expect(
    await withStateMigrationBackupForTest(options, () =>
      repairAurotroneStateDatabaseSchema(options),
    ),
  ).toEqual({ changes, warnings });
}

export function captureStateDatabaseFailure(run: () => unknown) {
  return captureThrown(run, "Expected operation to fail");
}

export function expectStateSchemaMigrationRequired(
  run: () => unknown,
  expected: {
    kind: AurotroneStateDatabaseSchemaMigrationRequiredError["kind"];
    pathname: string;
  },
): void {
  const caught = captureStateDatabaseFailure(run);
  expect(caught).toBeInstanceOf(AurotroneStateDatabaseSchemaMigrationRequiredError);
  expect(caught).toMatchObject(expected);
}
