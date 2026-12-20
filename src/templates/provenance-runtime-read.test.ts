import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createTempDirTracker } from "../../test/helpers/temp-dir.js";
import { executeSqliteQuerySync, getNodeSqliteKysely } from "../infra/kysely-sync.js";
import type { DB } from "../state/aurotrone-state-db.generated.js";
import {
  closeAurotroneStateDatabaseAsync,
  closeAurotroneStateDatabaseForTest,
  openAurotroneStateDatabase,
  runAurotroneStateWriteTransaction,
} from "../state/aurotrone-state-db.js";
import {
  prepareTemplateInstallSchemaVersions,
  readCachedTemplateInstallSchemaVersions,
} from "./provenance-runtime-read.js";
import { makeProvenancePlan, seedLegacyTemplateInstall } from "./provenance.test-helpers.js";

const tempDirs = createTempDirTracker();
const emptyOwnership = { kind: "ready", schemaVersions: new Map() };
const snapshot = async (options: Parameters<typeof prepareTemplateInstallSchemaVersions>[0]) => {
  (await prepareTemplateInstallSchemaVersions(options)).publish();
  return readCachedTemplateInstallSchemaVersions(options);
};
afterEach(async () => {
  await closeAurotroneStateDatabaseAsync();
  closeAurotroneStateDatabaseForTest();
  tempDirs.cleanup();
});

describe("Template runtime provenance cache", () => {
  it.each(["absent", "existing"])(
    "reads empty %s state without WAL/SHM sidecars",
    async (state) => {
      const root = tempDirs.make("aurotrone-template-runtime-provenance-empty-");
      const options = { env: { AUROTRONE_STATE_DIR: root } };
      if (state === "existing") {
        openAurotroneStateDatabase(options);
        closeAurotroneStateDatabaseForTest();
      }
      expect(await snapshot(options)).toMatchObject(emptyOwnership);
      const stateFile = join(root, "state", "aurotrone.sqlite");
      expect(["-wal", "-shm"].map((suffix) => existsSync(stateFile + suffix))).toEqual([
        false,
        false,
      ]);
    },
  );

  it("reloads legacy ownership after closure and fails closed when the database disappears", async () => {
    const root = tempDirs.make("aurotrone-template-runtime-provenance-");
    const options = { env: { AUROTRONE_STATE_DIR: root } };
    const database = openAurotroneStateDatabase(options);

    expect(await snapshot(options)).toMatchObject(emptyOwnership);

    const { plan } = await makeProvenancePlan(root, { schemaVersion: 1, agent: { id: "worker" } });
    const { schemaVersion, agentConfigDigest } = seedLegacyTemplateInstall(plan, options);
    await closeAurotroneStateDatabaseAsync();
    expect(await snapshot(options)).toMatchObject({
      kind: "ready",
      schemaVersions: new Map([["worker", { kind: "ok", schemaVersion, agentConfigDigest }]]),
    });

    runAurotroneStateWriteTransaction(
      ({ db }) =>
        executeSqliteQuerySync(
          db,
          getNodeSqliteKysely<Pick<DB, "template_installs">>(db)
            .deleteFrom("template_installs")
            .where("agent_id", "=", "worker"),
        ),
      options,
    );
    await closeAurotroneStateDatabaseAsync();
    expect(await snapshot(options)).toEqual(emptyOwnership);

    seedLegacyTemplateInstall(plan, options);
    await closeAurotroneStateDatabaseAsync();
    (await prepareTemplateInstallSchemaVersions(options)).publish();

    openAurotroneStateDatabase(options);
    await closeAurotroneStateDatabaseAsync();
    rmSync(database.path);
    expect(await snapshot(options)).toMatchObject({
      kind: "state-error",
      knownAgentIds: new Set(["worker"]),
      ownershipUnknown: true,
    });
  });
});
