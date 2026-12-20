import { constants } from "node:sqlite";
import { expect, it } from "vitest";
import { requireNativeSqliteDatabase } from "../test-utils/native-sqlite.js";
import { withAurotroneTestState } from "../test-utils/aurotrone-test-state.js";
import { withExistingAurotroneStateDatabaseReadOnly } from "./aurotrone-state-db-readonly.js";
import { openAurotroneStateDatabase } from "./aurotrone-state-db.js";
import { assertAurotroneStateWriteAllowed } from "./aurotrone-state-ownership.js";

it("keeps prepared queries reusable across ordinary reads and ownership checks", async () => {
  await withAurotroneTestState({ label: "state-prepared-reads" }, async ({ env }) => {
    const { db, path } = openAurotroneStateDatabase({ env });
    db.exec("CREATE TABLE prepared_read (value INTEGER); INSERT INTO prepared_read VALUES (42)");
    let readPreparations = 0;
    requireNativeSqliteDatabase(db).setAuthorizer((action, table) => {
      if (action === constants.SQLITE_READ && table === "prepared_read") {
        readPreparations++;
      }
      return constants.SQLITE_OK;
    });
    const read = db.prepare("SELECT value FROM prepared_read");
    expect(read.get()).toEqual({ value: 42 });
    expect(readPreparations).toBe(1);

    for (let iteration = 0; iteration < 3; iteration++) {
      expect(withExistingAurotroneStateDatabaseReadOnly(() => read.get(), { env })).toEqual({
        value: 42,
      });
      assertAurotroneStateWriteAllowed({ database: db, databasePath: path, env });
      expect(read.get()).toEqual({ value: 42 });
    }

    expect(readPreparations).toBe(1);
  });
});
