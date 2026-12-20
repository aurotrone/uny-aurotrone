import { afterEach, expect, it } from "vitest";
import { trackSqliteStatementExecutions } from "../../test/helpers/sqlite-statement-execution-counter.js";
import { useAutoCleanupTempDirTracker } from "../../test/helpers/temp-dir.js";
import { runSqliteReadOperationSync } from "../infra/sqlite-schema-facts.js";
import { requireNativeSqliteDatabase } from "../test-utils/native-sqlite.js";
import { AUROTRONE_STATE_SCHEMA_VERSION } from "./aurotrone-state-db-contract.js";
import {
  closeAurotroneStateDatabaseForTest,
  openAurotroneStateDatabase,
} from "./aurotrone-state-db.js";
import { inspectStateDatabaseSchema } from "./aurotrone-state-schema-preflight.js";

const tempDirs = useAutoCleanupTempDirTracker(afterEach);
afterEach(() => {
  closeAurotroneStateDatabaseForTest();
});

it("reuses admitted headers while observing writes and retaining explicit verification", () => {
  const env = { AUROTRONE_STATE_DIR: tempDirs.make("state-header-admission-") };
  const state = openAurotroneStateDatabase({ env });
  const database = requireNativeSqliteDatabase(state.db);
  const inspect = (verifyCurrentSchemaShape = false) =>
    runSqliteReadOperationSync(database, () =>
      inspectStateDatabaseSchema(database, {
        pathname: state.path,
        supportedVersion: AUROTRONE_STATE_SCHEMA_VERSION,
        scope: "state",
        purpose: verifyCurrentSchemaShape ? "maintenance" : "runtime",
        verifyCurrentSchemaShape,
      }),
    ).schemas;
  const probes = trackSqliteStatementExecutions(database, ["header"], (sql) =>
    /^PRAGMA\s+user_version\s*;?$/iu.test(sql.trim()) ? "header" : null,
  );
  try {
    expect(inspect()).toEqual({ incompatible: [], indeterminate: [] });
    expect(probes.counts.header).toBe(0);
    expect(inspect(true)).toEqual({ incompatible: [], indeterminate: [] });
    expect(probes.counts.header).toBe(1);

    database.exec(`PRAGMA user_version = ${AUROTRONE_STATE_SCHEMA_VERSION + 1};`);
    expect(inspect()).toMatchObject({
      incompatible: [
        { kind: "state", path: state.path, foundVersion: AUROTRONE_STATE_SCHEMA_VERSION + 1 },
      ],
      indeterminate: [],
    });
    database.exec(
      `PRAGMA user_version = ${AUROTRONE_STATE_SCHEMA_VERSION}; DROP TABLE schema_meta;`,
    );
    expect(inspect(true)).toMatchObject({
      incompatible: [],
      indeterminate: [{ kind: "state", path: state.path }],
    });
  } finally {
    probes.restore();
  }
});
