import path from "node:path";
import { withTempHome } from "aurotrone/plugin-sdk/test-env";
import { describe, expect, it } from "vitest";
import { closeAurotroneAgentDatabaseByPathAsync } from "../../state/aurotrone-agent-db-lifecycle.js";
import {
  registerAurotroneAgentDatabase,
  unregisterAurotroneAgentDatabase,
} from "../../state/aurotrone-agent-db-registry.js";
import { openAurotroneAgentDatabase } from "../../state/aurotrone-agent-db.js";
import {
  loadSessionEntry,
  loadSessionEntryReadOnly,
  replaceSessionEntry,
} from "./session-accessor.js";
import { resolveSqliteTargetFromSessionStorePath } from "./session-sqlite-target.js";

describe("explicit SQLite session target ownership", () => {
  it("keeps scoped rows for multiple agents in one exact SQLite locator", async () => {
    await withTempHome(async (home) => {
      const env = { ...process.env, AUROTRONE_STATE_DIR: path.join(home, ".aurotrone") };
      const storePath = path.join(home, "shared.sqlite");
      const mainScope = {
        agentId: "main",
        defaultAgentId: "main",
        env,
        sessionKey: "agent:main:main",
        storePath,
      };
      const opsScope = {
        agentId: "ops",
        defaultAgentId: "main",
        env,
        sessionKey: "agent:ops:main",
        storePath,
      };

      const now = Date.now();
      await replaceSessionEntry(mainScope, { sessionId: "main-session", updatedAt: now });
      await replaceSessionEntry(opsScope, { sessionId: "ops-session", updatedAt: now + 1 });

      expect(loadSessionEntry(mainScope)).toMatchObject({ sessionId: "main-session" });
      expect(loadSessionEntry(opsScope)).toMatchObject({ sessionId: "ops-session" });
    });
  });

  it.each(["missing", "ambiguous"])(
    "honors cold durable ownership when registration is %s",
    async (registration) => {
      await withTempHome(async (home) => {
        const stateDir = path.join(home, ".aurotrone");
        const env = { ...process.env, AUROTRONE_STATE_DIR: stateDir };
        const databasePath = path.join(home, "shared.sqlite");
        openAurotroneAgentDatabase({ agentId: "ops", env, path: databasePath });
        await closeAurotroneAgentDatabaseByPathAsync(databasePath);
        if (registration === "missing") {
          unregisterAurotroneAgentDatabase({ agentId: "ops", env, path: databasePath });
        } else {
          registerAurotroneAgentDatabase({ agentId: "main", env, path: databasePath });
        }

        expect(resolveSqliteTargetFromSessionStorePath(databasePath, { env })).toMatchObject({
          agentId: "ops",
          ownerSource: "database-path",
          path: databasePath,
        });
      });
    },
  );

  it.each([
    { locator: "shared.sqlite", database: "shared.sqlite", ownerSource: "database-registry" },
    { locator: "shared.json", database: "shared.sqlite", ownerSource: "database-registry" },
    { locator: "shared.json", database: "shared.main.sqlite", ownerSource: "registered-suffixed" },
  ])(
    "rejects a mismatched physical owner for $locator in $database",
    async ({ locator, database, ownerSource }) => {
      await withTempHome(async (home) => {
        const env = { ...process.env, AUROTRONE_STATE_DIR: path.join(home, ".aurotrone") };
        const storePath = path.join(home, locator);
        const databasePath = path.join(home, database);
        openAurotroneAgentDatabase({ agentId: "ops", env, path: databasePath });
        await closeAurotroneAgentDatabaseByPathAsync(databasePath);
        unregisterAurotroneAgentDatabase({ agentId: "ops", env, path: databasePath });
        registerAurotroneAgentDatabase({ agentId: "main", env, path: databasePath });

        expect(resolveSqliteTargetFromSessionStorePath(storePath, { env })).toMatchObject({
          agentId: "main",
          ownerSource,
          path: databasePath,
        });
        expect(() =>
          loadSessionEntryReadOnly({
            agentId: "main",
            env,
            storePath,
            sessionKey: "agent:main:main",
          }),
        ).toThrow("belongs to agent ops; requested agent main");
      });
    },
  );
});
