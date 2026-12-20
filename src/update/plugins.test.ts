import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import { createServer, type ServerResponse } from "node:http";
import { expect, it, vi } from "vitest";
import { createDeferred, withinTest } from "../../test/helpers/promise.js";
import { writeCliPluginFixture } from "../cli/cli-fixtures.test-support.js";
import { CliPluginInvocationResources } from "../cli/plugin-invocation-resources.js";
import * as pluginLifecycleClient from "../cli/plugins-lifecycle-client.js";
import * as configPreparation from "../cli/update-cli/update-command-config.js";
import * as watcherModule from "../gateway/update-run-watcher.js";
import * as windowsBoot from "../gateway/windows-boot-plugin-command.js";
import { listDirectoryTreeStrict } from "../infra/directory-walk.js";
import { openNodeSqliteDatabase } from "../infra/node-sqlite.js";
import { createGatewayUpdateLifecycle } from "../infra/update-check-lifecycle.js";
import * as installStatus from "../infra/update-install-status.js";
import * as pluginRecords from "../plugins/installed-plugin-index-records.js";
import * as pluginLease from "../plugins/plugin-lifecycle-lease.js";
import { withPluginLifecycleLease } from "../plugins/plugin-lifecycle-lease.js";
import { seedInstalledPluginIndex } from "../plugins/test-helpers/installed-plugin-index.js";
import * as processExec from "../process/exec.js";
import { AUROTRONE_STATE_SCHEMA_VERSION } from "../state/aurotrone-state-db-contract.js";
import {
  closeAurotroneStateDatabaseAsync,
  openAurotroneStateDatabase,
} from "../state/aurotrone-state-db.js";
import { createTestGatewayScheduler } from "../test-utils/gateway-scheduler-clock.js";
import { withAurotroneTestState } from "../test-utils/aurotrone-test-state.js";
import { reserveTestPortListener } from "../test-utils/port-claims.js";
import { schedulePluginMaintenance } from "./gateway-trial.js";
import { maintainPlugins } from "./plugins.js";
import { writeTrial } from "./store.js";

const maintenanceOptions = {
  channel: "stable",
  timeoutMs: 5_000,
  acceptCapabilities: false,
} as const;

it.each(["DELETE", "WAL"])(
  "defers candidate maintenance without touching older serving state (%s)",
  async (journalMode) => {
    await withAurotroneTestState({ label: "candidate-plugin-schema" }, async (state) => {
      await state.writeConfig({ plugins: { allow: [] } });
      const database = openAurotroneStateDatabase();
      const file = database.path;
      await closeAurotroneStateDatabaseAsync();
      const old = openNodeSqliteDatabase(file);
      old.exec(`PRAGMA journal_mode = ${journalMode};
        PRAGMA user_version = ${AUROTRONE_STATE_SCHEMA_VERSION - 1};
        UPDATE config_machine_state SET value_json = '${AUROTRONE_STATE_SCHEMA_VERSION - 1}'
          WHERE state_key = 'state.schema.contentVersion';`);
      const snapshot = async () => {
        const files = await listDirectoryTreeStrict(state.stateDir);
        const contents = await Promise.all(
          files
            .filter((entry) => entry.dirent.isFile())
            .map(async ({ relativePath }) => {
              const bytes = await fs.readFile(state.statePath(relativePath));
              return [relativePath, createHash("sha256").update(bytes).digest("hex")] as const;
            }),
        );
        return Object.fromEntries(contents);
      };
      const prepare = vi.spyOn(configPreparation, "preparePostCorePluginConfig");
      const index = vi.spyOn(pluginRecords, "loadInstalledPluginIndexInstallRecords");
      const lease = vi.spyOn(pluginLease, "withPluginLifecycleLease");
      try {
        const before = await snapshot();
        const json = JSON.stringify(await maintainPlugins(maintenanceOptions));
        expect(JSON.parse(json)).toEqual({
          status: "warning",
          changed: false,
          warnings: [
            {
              reason: "state-schema-older",
              message:
                "Plugin maintenance deferred: the serving state schema is older. The activated build will converge plugins after readiness.",
              guidance: [],
            },
          ],
          sync: {
            changed: false,
            switchedToBundled: [],
            switchedToNpm: [],
            warnings: [],
            errors: [],
          },
          npm: { changed: false, outcomes: [] },
          integrityDrifts: [],
        });
        expect(await snapshot()).toEqual(before);
        expect(prepare).not.toHaveBeenCalled();
        expect(index).not.toHaveBeenCalled();
        expect(lease).not.toHaveBeenCalled();
      } finally {
        prepare.mockRestore();
        index.mockRestore();
        lease.mockRestore();
        old.close();
      }
    });
  },
);

it.each(["missing", "current", "trial"] as const)(
  "runs ordinary plugin maintenance with %s state",
  async (kind) => {
    await withAurotroneTestState(
      { label: "plugin-maintenance-schema", env: { AUROTRONE_DISABLE_BUNDLED_PLUGINS: "1" } },
      async (state) => {
        await state.writeConfig({ plugins: { allow: [] } });
        if (kind !== "missing") {
          const database = openAurotroneStateDatabase();
          const file = database.path;
          await closeAurotroneStateDatabaseAsync();
          if (kind === "trial") {
            const old = openNodeSqliteDatabase(file);
            old.exec(`PRAGMA user_version = ${AUROTRONE_STATE_SCHEMA_VERSION - 1};
              UPDATE config_machine_state SET value_json = '${AUROTRONE_STATE_SCHEMA_VERSION - 1}'
                WHERE state_key = 'state.schema.contentVersion';`);
            old.close();
            await writeTrial({
              v: 2,
              runId: "candidate-trial",
              phase: "trial",
              target: "releases/new/aurotrone",
              previous: "releases/old/aurotrone",
              version: "2026.11.12",
              attempts: 0,
              createdAt: 0,
            });
          }
        }
        expect(await maintainPlugins(maintenanceOptions)).toMatchObject({
          status: "ok",
          changed: false,
        });
        const inspected = openNodeSqliteDatabase(state.statePath("state", "aurotrone.sqlite"), {
          readOnly: true,
        });
        try {
          expect(inspected.prepare("PRAGMA user_version").get()).toEqual({
            user_version: AUROTRONE_STATE_SCHEMA_VERSION,
          });
        } finally {
          inspected.close();
        }
      },
    );
  },
);

it("fails explicitly on unreadable serving state instead of deferring", async () => {
  await withAurotroneTestState({ label: "unreadable-plugin-schema" }, async (state) => {
    await state.writeConfig({ plugins: { allow: [] } });
    await fs.mkdir(state.statePath("state"), { recursive: true });
    await fs.writeFile(state.statePath("state", "aurotrone.sqlite"), "not a SQLite database");
    await expect(maintainPlugins(maintenanceOptions)).rejects.toThrow(/database/i);
  });
});

it("converges plugins after a ready Gateway has migrated the deferred serving state", async () => {
  await withAurotroneTestState(
    { label: "ready-plugin-schema", env: { AUROTRONE_DISABLE_BUNDLED_PLUGINS: "1" } },
    async (state) => {
      await state.writeConfig({ plugins: { allow: [] } });
      const file = openAurotroneStateDatabase().path;
      await closeAurotroneStateDatabaseAsync();
      const old = openNodeSqliteDatabase(file);
      old.exec(`PRAGMA user_version = ${AUROTRONE_STATE_SCHEMA_VERSION - 1};
        UPDATE config_machine_state SET value_json = '${AUROTRONE_STATE_SCHEMA_VERSION - 1}'
          WHERE state_key = 'state.schema.contentVersion';`);
      old.close();
      expect(await maintainPlugins(maintenanceOptions)).toMatchObject({
        status: "warning",
        changed: false,
      });

      openAurotroneStateDatabase();
      const backgroundWork: Promise<void>[] = [];
      const wake = vi
        .spyOn(watcherModule, "wakeUpdateRunWatcher")
        .mockImplementation((_id, work) => {
          if (work) {
            backgroundWork.push(work());
          }
          return true;
        });
      const reload = vi
        .spyOn(pluginLifecycleClient, "resolvePluginBatchReload")
        .mockResolvedValue(undefined);
      const installation = vi
        .spyOn(installStatus, "resolveStartupInstallStatus")
        .mockResolvedValue({
          root: null,
          status: { root: null, installKind: "package", packageManager: "npm" },
          installReceipt: null,
        });
      const run =
        process.platform === "win32"
          ? vi.spyOn(windowsBoot, "runWindowsBootPluginCommand")
          : vi.spyOn(processExec, "runCommandWithTimeout");
      run.mockImplementationOnce(async () => ({
        stdout: JSON.stringify(await maintainPlugins(maintenanceOptions)),
        stderr: "",
        code: 0,
        signal: null,
        killed: false,
        termination: "exit",
      }));
      const scheduler = createTestGatewayScheduler();
      const lifecycle = createGatewayUpdateLifecycle(scheduler);
      try {
        await lifecycle.initialize();
        schedulePluginMaintenance({});
        await Promise.all(backgroundWork);
        expect(run).toHaveBeenCalledOnce();
        expect(installation).toHaveBeenCalledOnce();
        const result = await run.mock.results[0]?.value;
        expect(result && JSON.parse(result.stdout)).toMatchObject({ status: "ok", changed: false });
      } finally {
        await Promise.all(backgroundWork);
        await Promise.all([lifecycle.stop(), scheduler.stop()]);
        run.mockRestore();
        installation.mockRestore();
        reload.mockRestore();
        wake.mockRestore();
      }
    },
  );
});

it("closes the AuroHub request and releases the lease on CLI interruption", async ({ signal }) => {
  await withAurotroneTestState(
    {
      label: "interrupted-plugin-maintenance",
      applyEnv: false,
      env: {
        AUROTRONE_DISABLE_BUNDLED_PLUGINS: "1",
        AUROHUB_TOKEN: undefined,
        AUROHUB_AUTH_TOKEN: undefined,
        no_proxy: "127.0.0.1",
      },
    },
    async (state) => {
      const pluginId = "maintenance-fixture";
      const installPath = state.statePath("extensions", pluginId);
      const config = { plugins: { allow: [pluginId], entries: { [pluginId]: { enabled: true } } } };
      await state.writeConfig(config);
      await writeCliPluginFixture(
        installPath,
        pluginId,
        { id: pluginId },
        "export default { register() {} };\n",
      );

      const arrived = createDeferred<string>();
      const closed = createDeferred();
      let held: ServerResponse | undefined;
      let cleaningUp = false;
      let requests = 0;
      const registry = await reserveTestPortListener({
        offsets: [0],
        signal,
        createListener: () =>
          createServer((req, res) => {
            requests++;
            if (cleaningUp || held) {
              res.writeHead(400).end();
              return;
            }
            held = res;
            req.socket.once("close", () => closed.resolve());
            arrived.resolve(`${req.method} ${req.url}`);
          }),
      });
      const invocation = new CliPluginInvocationResources();
      const interrupted = new DOMException("CLI stopping (SIGTERM)", "AbortError");
      try {
        const aurohubUrl = `http://127.0.0.1:${registry.claim.port}`;
        state.envVars.AUROTRONE_AUROHUB_URL = aurohubUrl;
        state.envVars.AUROHUB_CONFIG_PATH = state.path("unused-aurohub-config.json");
        state.applyEnv();
        await seedInstalledPluginIndex(
          {
            [pluginId]: {
              source: "aurohub",
              spec: `aurohub:${pluginId}`,
              aurohubPackage: pluginId,
              aurohubFamily: "code-plugin",
              aurohubUrl,
              installPath,
              version: "1.0.0",
            },
          },
          { config },
        );
        const tryLease = () =>
          withPluginLifecycleLease({ waitMs: 0 }, async (lease) => lease.assertOwned());
        const maintenance = invocation.run(() =>
          maintainPlugins({ channel: "stable", timeoutMs: 120_000, acceptCapabilities: false }),
        );
        const request = await withinTest(Promise.race([arrived.promise, maintenance]), signal);
        expect(request, "Expected the installed plugin's AuroHub metadata request").toBe(
          "GET /api/v1/packages/maintenance-fixture",
        );
        await expect(tryLease()).rejects.toMatchObject({ outcome: { kind: "held" } });
        expect(held?.socket?.destroyed).toBe(false);
        invocation.beginClose(interrupted);

        const deadline = AbortSignal.any([signal, AbortSignal.timeout(5_000)]);
        await expect(
          withinTest(closed.promise, deadline),
          "CLI interruption must close the held AuroHub metadata socket before the fixture replies",
        ).resolves.toBeUndefined();
        await expect(withinTest(maintenance, deadline)).rejects.toBe(interrupted);
        await expect(tryLease()).resolves.toBeUndefined();
        expect(requests).toBe(1);
      } finally {
        cleaningUp = true;
        invocation.beginClose(interrupted);
        if (held && !held.destroyed) {
          held.writeHead(400).end();
        }
        try {
          await invocation.release();
        } finally {
          try {
            registry.listener.closeAllConnections();
            await registry.releaseListener();
          } finally {
            await registry.claim.release();
          }
        }
      }
    },
  );
});
