import fs from "node:fs";
import path from "node:path";
import { expect, it, vi } from "vitest";
import { openNodeSqliteDatabase } from "../infra/node-sqlite.js";
import { readUpdatePhysicalDatabaseGenerations } from "../infra/update-physical-database-generations.js";
import { closeAurotroneAgentDatabaseByPathAsync } from "../state/aurotrone-agent-db-lifecycle.js";
import { openAurotroneAgentDatabase } from "../state/aurotrone-agent-db.js";
import { closeAurotroneStateDatabaseAsync } from "../state/aurotrone-state-db.js";
import { resolveAurotroneStateSqlitePath } from "../state/aurotrone-state-db.paths.js";
import { withAurotroneTestState } from "../test-utils/aurotrone-test-state.js";
import { createDoctorMaintenanceState } from "./doctor-maintenance-state.js";

it("drains an admitted custom agent outside the state root and retains original write capture", async () => {
  await withAurotroneTestState({ scenario: "external-service", layout: "split" }, async (state) => {
    const pathname = state.path("custom-agent", "aurotrone-agent.sqlite");
    const seeded = openAurotroneAgentDatabase({ agentId: "main", path: pathname, env: state.env });
    await closeAurotroneAgentDatabaseByPathAsync(seeded.path, "main");
    await closeAurotroneStateDatabaseAsync();
    const db = openNodeSqliteDatabase(pathname);
    db.exec(
      "PRAGMA auto_vacuum=NONE; VACUUM; CREATE TABLE retained(value TEXT); INSERT INTO retained VALUES('custom agent');",
    );
    db.close();
    expect(pathname.startsWith(`${state.stateDir}${path.sep}`)).toBe(false);

    const unrelatedEnv = { ...state.env, AUROTRONE_STATE_DIR: state.path("unrelated-state") };
    const unrelated = openAurotroneAgentDatabase({ agentId: "other", env: unrelatedEnv });
    const sharedPath = resolveAurotroneStateSqlitePath(state.env);
    const generations = await readUpdatePhysicalDatabaseGenerations([sharedPath, pathname]);
    const controller = new AbortController();
    const maintenance = await createDoctorMaintenanceState({
      params: {
        root: null,
        options: { repair: true, nonInteractive: true },
        runtime: { log: vi.fn(), error: vi.fn(), exit: vi.fn() },
        databaseGenerations: generations,
      },
      env: state.env,
      signal: controller.signal,
      deadline: () => undefined,
      assertReadCurrent() {},
      settle: (operation) => operation(),
      warn: vi.fn(),
    });
    try {
      await maintenance.acquire();
      const held = maintenance.owner!.run(() =>
        openAurotroneAgentDatabase({
          agentId: "main",
          path: pathname,
          env: state.env,
        }),
      );
      expect(held.db.isOpen).toBe(true);
      await expect(
        maintenance.enableSqliteReclamation([
          {
            agentId: "main",
            path: pathname,
            realPath: fs.realpathSync(pathname),
            source: "configured",
          },
        ]),
      ).resolves.toEqual({ warnings: [] });
      expect(held.db.isOpen).toBe(false);
      expect(unrelated.db.isOpen).toBe(true);
      const observed = openNodeSqliteDatabase(pathname, { readOnly: true });
      try {
        expect(observed.prepare("PRAGMA auto_vacuum").get()?.auto_vacuum).toBe(2);
        expect(observed.prepare("SELECT value FROM retained").get()?.value).toBe("custom agent");
      } finally {
        observed.close();
      }
      expect(maintenance.receipt).toBeUndefined();
      await maintenance.release();
      expect(maintenance.receipt).toMatchObject({ unchanged: false });
      expect(maintenance.receipt?.generations[pathname]).not.toBe(generations[pathname]);
    } finally {
      await maintenance.release();
      await closeAurotroneAgentDatabaseByPathAsync(unrelated.path, "other");
    }
  });
});
