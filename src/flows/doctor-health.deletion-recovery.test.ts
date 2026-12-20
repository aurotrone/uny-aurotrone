import "./doctor-health.test-support.js";
import fs from "node:fs";
import path from "node:path";
import { expect, it, vi } from "vitest";
import { prepareDoctorDatabasePreflight } from "../commands/doctor-database-preflight.js";
import * as nocow from "../commands/doctor-sqlite-nocow.js";
import type { AurotroneConfig } from "../config/types.aurotrone.js";
import { openNodeSqliteDatabase } from "../infra/node-sqlite.js";
import {
  createEvent,
  createLegacyDatabaseFixture,
} from "../infra/state-migrations.media-persistence.test-support.js";
import { readAgentDeletionRecoveryHolds } from "../state/agent-deletion-journal-recovery.kernel.js";
import { AUROTRONE_AGENT_SCHEMA_VERSION } from "../state/aurotrone-agent-db-contract.js";
import { closeAurotroneAgentDatabasesAsync } from "../state/aurotrone-agent-db-lifecycle.js";
import { unregisterAurotroneAgentDatabase } from "../state/aurotrone-agent-db-registry.js";
import { openAurotroneAgentDatabase } from "../state/aurotrone-agent-db.js";
import {
  closeAurotroneStateDatabaseAsync,
  closeAurotroneStateDatabaseForTest,
  openAurotroneStateDatabase,
  runAurotroneStateWriteTransaction,
} from "../state/aurotrone-state-db.js";
import { beginAgentDeletionJournal } from "../test-utils/agent-deletion-journal.js";
import { withAurotroneTestState } from "../test-utils/aurotrone-test-state.js";
import { runDoctorHealthFlow } from "./doctor-health.js";

const { mocks, createDoctorRuntime, createDoctorConfig } =
  await import("./doctor-health.test-support.js");
const repairOptions = { repair: true, nonInteractive: true };
function execState(sql: string, env: NodeJS.ProcessEnv) {
  runAurotroneStateWriteTransaction((database) => database.db.exec(sql), { env });
}

it("refreshes supplied missing-history discovery after maintenance admits a newer configured store", async () => {
  await withAurotroneTestState({ scenario: "minimal" }, async (state) => {
    const before: AurotroneConfig = { agents: { entries: { main: {} } } };
    await state.writeConfig(before);
    const legacy = { env: state.env, eventsBySession: {}, schemaVersion: 19 };
    const mainPath = createLegacyDatabaseFixture(legacy);
    const lateDir = state.path("external-agent");
    const latePath = createLegacyDatabaseFixture({
      agentId: "late",
      ...legacy,
      path: path.join(lateDir, "aurotrone-agent.sqlite"),
    });
    unregisterAurotroneAgentDatabase({ agentId: "late", path: latePath, env: state.env });
    execState("DROP TABLE agent_deletion_journal", state.env);
    closeAurotroneStateDatabaseForTest();
    const prepared = await prepareDoctorDatabasePreflight({ cfg: before });
    const targets = prepared.agentDatabaseMigrationDiscovery?.discovery.unverifiedTargets;
    expect(targets?.map((target) => target.path)).toEqual([mainPath]);

    const after: AurotroneConfig = {
      agents: { ownership: "explicit", entries: { main: {}, late: { agentDir: lateDir } } },
    };
    await state.writeConfig(after);
    mocks.config.mockReturnValue(after);
    fs.writeFileSync(state.path("package.json"), '{"name":"aurotrone"}');
    mocks.packageRoot.mockReturnValue(state.root);
    mocks.runContributions.mockReset();
    mocks.emulateNativeInstall = false;
    const configFlow = await import("../commands/doctor-config-flow.js");
    const loadConfig = vi.spyOn(configFlow, "loadAndMaybeMigrateDoctorConfig");
    const runtime = createDoctorRuntime();
    try {
      await runDoctorHealthFlow(runtime, repairOptions, undefined, prepared);
      expect(runtime.exit).not.toHaveBeenCalled();
      expect(loadConfig).toHaveBeenCalledOnce();
      expect(
        loadConfig.mock.calls[0]?.[0].agentDatabaseMigrationDiscovery?.discovery.targets
          .map(({ agentId, path: databasePath, source }) => ({
            agentId,
            path: databasePath,
            source,
          }))
          .toSorted((left, right) => left.agentId.localeCompare(right.agentId)),
      ).toEqual([
        { agentId: "late", path: latePath, source: "configured" },
        { agentId: "main", path: mainPath, source: "configured" },
      ]);
      for (const [agentId, pathname] of Object.entries({ main: mainPath, late: latePath })) {
        using database = openNodeSqliteDatabase(pathname, { readOnly: true });
        expect(database.prepare("PRAGMA user_version").get()?.user_version).toBe(
          AUROTRONE_AGENT_SCHEMA_VERSION,
        );
        expect(
          database.prepare("SELECT * FROM schema_meta WHERE meta_key = 'primary'").get(),
        ).toMatchObject({
          role: "agent",
          agent_id: agentId,
          schema_version: AUROTRONE_AGENT_SCHEMA_VERSION,
        });
      }
    } finally {
      loadConfig.mockRestore();
      mocks.emulateNativeInstall = true;
      closeAurotroneStateDatabaseForTest();
    }
  });
});

it("keeps a newly quarantined pending deletion out of update reclamation", async () => {
  await withAurotroneTestState(
    { scenario: "external-service", env: { AUROTRONE_UPDATE_IN_PROGRESS: "1" } },
    async (state) => {
      const cfg = createDoctorConfig(state);
      await state.writeConfig(cfg);
      const agentPath = openAurotroneAgentDatabase({ agentId: "main", env: state.env }).path;
      await closeAurotroneAgentDatabasesAsync(state.stateDir);
      await closeAurotroneStateDatabaseAsync();
      {
        using agent = openNodeSqliteDatabase(agentPath);
        agent.exec("PRAGMA auto_vacuum=NONE; VACUUM;");
        expect(agent.prepare("PRAGMA auto_vacuum").get()?.auto_vacuum).toBe(0);
      }
      beginAgentDeletionJournal(
        {
          agentId: "main",
          operationId: "interrupted-deletion",
          agentDir: path.dirname(agentPath),
          workspaceDir: state.workspaceDir,
          sessionsDir: path.join(state.stateDir, "agents", "main", "sessions"),
          databasePaths: [agentPath],
          deleteFiles: false,
        },
        { env: state.env },
      );
      execState(
        "UPDATE agent_deletion_journal SET cleanup_paths_json = '[' WHERE agent_id = 'main'",
        state.env,
      );
      await closeAurotroneStateDatabaseAsync();
      const bytes = fs.readFileSync(agentPath);
      const inode = fs.statSync(agentPath).ino;
      mocks.config.mockReturnValue(cfg);
      mocks.packageRoot.mockReturnValue(process.cwd());
      mocks.runContributions.mockReset();
      const runtime = createDoctorRuntime();

      await runDoctorHealthFlow(runtime, repairOptions);

      expect(runtime.exit).not.toHaveBeenCalled();
      expect(readAgentDeletionRecoveryHolds(openAurotroneStateDatabase({ env: state.env }))).toEqual(
        [{ agentId: "main", path: agentPath }],
      );
      expect(runtime.log.mock.calls.flat().join("\n")).toContain(agentPath);
      expect(fs.readFileSync(agentPath)).toEqual(bytes);
      expect(fs.statSync(agentPath).ino).toBe(inode);
    },
  );
});

it("retries deferred missing-history ownership once config flow saves the migrated roster", async () => {
  await withAurotroneTestState({ scenario: "minimal" }, async (state) => {
    const event = createEvent({
      id: "kept",
      parentId: null,
      timestamp: 1000,
      message: { role: "user", content: "kept" },
    });
    const mainPath = createLegacyDatabaseFixture({
      env: state.env,
      eventsBySession: { kept: [event] },
      schemaVersion: 19,
    });
    execState("DROP TABLE agent_deletion_journal", state.env);
    closeAurotroneStateDatabaseForTest();
    await state.writeConfig({ agents: { list: [{ id: "main", default: true }] } });
    const after: AurotroneConfig = { agents: { entries: { main: {} } } };
    mocks.config.mockReturnValue(after);
    fs.writeFileSync(state.path("package.json"), '{"name":"aurotrone"}');
    mocks.packageRoot.mockReturnValue(state.root);
    mocks.runContributions.mockReset();
    mocks.emulateNativeInstall = false;
    const configFlow = await import("../commands/doctor-config-flow.js");
    const migrateConfig = configFlow.loadAndMaybeMigrateDoctorConfig;
    const loadConfig = vi
      .spyOn(configFlow, "loadAndMaybeMigrateDoctorConfig")
      .mockImplementation(async (params) => {
        await state.writeConfig(after);
        return await migrateConfig(params);
      });
    const inspectNoCow = vi.spyOn(nocow, "inspectDoctorSqliteNoCow");
    const runtime = createDoctorRuntime();
    try {
      await runDoctorHealthFlow(runtime, repairOptions);

      expect(runtime.exit).not.toHaveBeenCalled();
      const output = runtime.log.mock.calls.flat().join("\n");
      expect(output).toContain("Reconstructed the missing agent deletion journal");
      expect(output).not.toContain("ownership configuration could not be verified");
      expect(readAgentDeletionRecoveryHolds(openAurotroneStateDatabase({ env: state.env }))).toEqual(
        [],
      );
      {
        using database = openNodeSqliteDatabase(mainPath, { readOnly: true });
        expect(database.prepare("PRAGMA user_version").get()?.user_version).toBe(
          AUROTRONE_AGENT_SCHEMA_VERSION,
        );
      }
      expect(inspectNoCow.mock.calls.flatMap(([paths]) => paths)).toContain(mainPath);
    } finally {
      loadConfig.mockRestore();
      inspectNoCow.mockRestore();
      mocks.emulateNativeInstall = true;
      closeAurotroneStateDatabaseForTest();
    }
  });
});
