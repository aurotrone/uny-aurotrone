import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it, vi } from "vitest";
import {
  closeDeletedAgentDatabases,
  reviveAgentDatabases,
} from "../state/aurotrone-agent-db-readers.js";
import { closeAurotroneAgentDatabasesForTest } from "../state/aurotrone-agent-db.js";
import { PROVIDER_ID } from "./prepared-model-catalog-worker.test-support.js";
import { loadPreparedModelRuntimeAuth } from "./prepared-model-runtime-auth.js";
import { retirePreparedModelRuntimeAgent } from "./prepared-model-runtime.js";
import { createCatalogFleetFixture } from "./test-helpers/prepared-model-catalog-fleet-fixture.js";
import { usePreparedCatalogWorkerFixtures } from "./test-helpers/prepared-model-catalog-worker-fixture.js";

const { makeTempDir, readCatalogWorkers } = usePreparedCatalogWorkerFixtures();
const createFleetFixture = createCatalogFleetFixture(makeTempDir);

function leaveWalMode(databasePath: string): unknown {
  const db = new DatabaseSync(databasePath, { timeout: 0 });
  try {
    return db.prepare("PRAGMA journal_mode=DELETE").get()?.journal_mode;
  } finally {
    db.close();
  }
}

describe("Gateway catalog worker agent database readers", () => {
  it("closes one agent's database readers without retiring the shared worker", async () => {
    vi.stubEnv("CODEX_HOME", makeTempDir("aurotrone-worker-empty-codex-"));
    const fixture = await createFleetFixture(undefined, false, { publication: "individual" });
    await Promise.all(
      fixture.snapshots.map((snapshot) =>
        loadPreparedModelRuntimeAuth(snapshot, { providerIds: [PROVIDER_ID] }),
      ),
    );
    const catalogWorkers = readCatalogWorkers();
    expect(catalogWorkers).toHaveLength(1);
    const [deleted, survivor] = fixture.agentIds.map((agentId) =>
      path.join(fixture.entries[agentId]!.agentDir, "aurotrone-agent.sqlite"),
    );
    await retirePreparedModelRuntimeAgent({
      agentId: fixture.agentIds[0]!,
      agentDirs: [path.dirname(deleted!)],
    });
    closeAurotroneAgentDatabasesForTest();

    try {
      expect(() => leaveWalMode(deleted!)).toThrow(/locked/);
      expect(() => leaveWalMode(survivor!)).toThrow(/locked/);
      await closeDeletedAgentDatabases(fixture.agentIds[0]!, [deleted!], {
        assertCurrentFinal() {},
        async assertCurrentAsync() {},
      });

      expect(leaveWalMode(deleted!)).toBe("delete");
      const survivorProfileId = `fleet:${fixture.agentIds[1]!}`;
      const survivorProfile = {
        type: "api_key",
        provider: "fleet-proof",
        key: "synthetic-survivor-after-deletion",
      };
      const writer = new DatabaseSync(survivor!, { timeout: 0 });
      try {
        writer.exec("BEGIN IMMEDIATE");
        expect(
          writer
            .prepare("UPDATE auth_profile_store SET store_json = ? WHERE store_key = ?")
            .run(
              JSON.stringify({ version: 1, profiles: { [survivorProfileId]: survivorProfile } }),
              "primary",
            ).changes,
        ).toBe(1);
        writer.exec("COMMIT");
      } finally {
        writer.close();
      }
      const survivorAuth = await loadPreparedModelRuntimeAuth(fixture.snapshots[1]!, {
        providerIds: [survivorProfile.provider],
      });
      expect(survivorAuth?.authStore.profiles[survivorProfileId]).toEqual(survivorProfile);
      expect(readCatalogWorkers()).toEqual(catalogWorkers);
      expect(catalogWorkers[0]!.threadId).not.toBe(-1);
    } finally {
      await reviveAgentDatabases([fixture.agentIds[0]!]);
    }
  });
});
