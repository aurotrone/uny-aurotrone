import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { getEnvironmentData } from "node:worker_threads";
import * as state from "aurotrone/plugin-sdk/plugin-state-test-runtime";
import { closeAurotroneStateDatabaseAsync } from "aurotrone/plugin-sdk/sqlite-runtime-testing";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getIMessageRuntime } from "../runtime.js";
import { installIMessageStateRuntimeForTest } from "../test-support/runtime.js";
import { advanceIMessageRecoveryCursor, loadIMessageRecoveryCursor } from "./recovery-cursor.js";

const configured: unknown = getEnvironmentData("aurotrone.test.state.conformance.connection");
const connection = typeof configured === "string" ? configured : undefined;
const DB = "local:/Users/bot/Library/Messages/chat.db";

describe.skipIf(!connection)("iMessage recovery cursor on PostgreSQL state", () => {
  const client = new pg.Client({ connectionString: connection });
  let stateDir: string;

  const withPostgres = <T>(run: () => Promise<T>) =>
    state.withDatabaseEngineSelection(
      {
        effectiveEngines: state.resolveDatabaseFamilyEngines({
          database: { engine: "sqlite", families: { state: { engine: "postgres" } } },
        }),
        postgres: { connection: connection!, schemaPrefix: "imessage_conformance" },
      },
      run,
    );

  beforeAll(async () => {
    installIMessageStateRuntimeForTest();
    stateDir = getIMessageRuntime().state.resolveStateDir();
    await client.connect();
  });

  afterAll(async () => {
    try {
      await closeAurotroneStateDatabaseAsync();
      using anchor = new DatabaseSync(path.join(stateDir, "state", "aurotrone.sqlite"), {
        readOnly: true,
      });
      const row = anchor.prepare("SELECT schema FROM aurotrone_engine_anchor").get() as
        | { schema: string }
        | undefined;
      if (row) {
        await client.query(`DROP SCHEMA IF EXISTS "${row.schema.replaceAll('"', '""')}" CASCADE`);
      }
    } finally {
      await client.end();
    }
  });

  it("loads, advances, and reloads the cursor at channel start (#184862)", async () => {
    await withPostgres(async () => {
      await expect(loadIMessageRecoveryCursor("default", DB)).resolves.toBeNull();
      await advanceIMessageRecoveryCursor("default", DB, 4321);
      await expect(loadIMessageRecoveryCursor("default", DB)).resolves.toBe(4321);
      await expect(loadIMessageRecoveryCursor("default", `${DB}-other`)).resolves.toBeNull();
    });
  });
});
