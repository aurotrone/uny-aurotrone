import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, expect, it } from "vitest";
import { createConfigIO } from "../config/io.factory.js";
import { replaceConfigFile } from "../config/mutate.js";
import {
  readDeferredPluginMigrations,
  recordDeferredPluginMigrations,
} from "../infra/deferred-plugin-migrations.js";
import {
  readPluginDoctorContracts,
  withDeferredPluginDoctorMigrations as withDeferredMigrations,
} from "../plugins/doctor-contract-registry.js";
import { seedInstalledPluginIndex } from "../plugins/test-helpers/installed-plugin-index.js";
import { closeStateDatabaseForTest } from "../test-utils/database-cleanup.js";
import { withAurotroneTestState } from "../test-utils/aurotrone-test-state.js";
import { runStartupConfigPreflight } from "./startup-config-preflight.js";

afterEach(closeStateDatabaseForTest);

it("publishes deferred official Teams listener pins before candidate startup", async () => {
  await withAurotroneTestState(
    { prefix: "aurotrone-deferred-teams-", layout: "home" },
    async (state) => {
      const { home, stateDir, configPath } = state;
      const bundledRoot = path.join(home, "bundled");
      const bundledTeams = path.join(bundledRoot, "msteams");
      await fs.mkdir(bundledTeams, { recursive: true });
      const write = (root: string, name: string, data: unknown) =>
        fs.writeFile(path.join(root, name), typeof data === "string" ? data : JSON.stringify(data));
      const contract = `export * from ${JSON.stringify(pathToFileURL(path.resolve("extensions/msteams/config-doctor-api.ts")).href)};\n`;
      const manifest = { id: "msteams", channels: ["msteams"], configSchema: { type: "object" } };
      await write(bundledTeams, "package.json", { type: "module" });
      for (const entry of ["config-doctor-api.js", "doctor-contract-api.js"]) {
        await write(bundledTeams, entry, contract);
      }
      await write(bundledTeams, "aurotrone.plugin.json", manifest);
      Object.assign(state.envVars, {
        AUROTRONE_HOME: undefined,
        AUROTRONE_BUNDLED_PLUGINS_DIR: bundledRoot,
        AUROTRONE_PLUGIN_CATALOG_PATHS: undefined,
        AUROTRONE_DISABLE_BUNDLED_PLUGINS: undefined,
        AUROTRONE_UPDATE_IN_PROGRESS: "1",
        AUROTRONE_UPDATE_PARENT_SUPPORTS_DOCTOR_CONFIG_WRITE: "1",
        AUROTRONE_UPDATE_POST_CORE_CONVERGENCE: undefined,
      });
      state.applyEnv();
      const config = {
        gateway: { mode: "local" as const },
        channels: { msteams: { enabled: true } },
        plugins: { allow: ["msteams"], entries: { msteams: { enabled: true } } },
      };
      const original = JSON.stringify(config);
      await fs.mkdir(stateDir, { recursive: true });
      await fs.writeFile(configPath, original);
      const root = path.join(home, ".aurotrone", "extensions", "msteams");
      await fs.mkdir(root, { recursive: true });
      await write(root, "package.json", {
        name: "@aurotrone/msteams",
        version: "2026.9.9",
        aurotrone: { extensions: ["./index.cjs"] },
      });
      await write(root, "index.cjs", "module.exports = {};\n");
      await write(root, "aurotrone.plugin.json", {
        ...manifest,
        channelConfigs: { msteams: { schema: { type: "object" } } },
        doctorContract: { configRepair: true },
      });
      await write(
        root,
        "doctor-contract-api.cjs",
        "module.exports = { normalizeCompatibilityConfig: ({ cfg }) => ({ config: cfg, changes: [] }) };\n",
      );
      await seedInstalledPluginIndex(
        {
          msteams: {
            source: "npm",
            spec: "@aurotrone/msteams@2026.9.9",
            resolvedName: "@aurotrone/msteams",
            version: "2026.9.9",
            installPath: root,
          },
        },
        { config },
      );
      await recordDeferredPluginMigrations({
        pending: [{ pluginId: "msteams", reason: "pending", command: "aurotrone doctor --fix" }],
      });
      const io = createConfigIO({ configPath, observe: false, shellEnvFallback: "defer" });
      const { snapshot, writeOptions } = await io.readConfigFileSnapshotForWrite();
      const migration = await withDeferredMigrations(
        readDeferredPluginMigrations().map(({ pluginId }) => pluginId),
        async () => {
          const contracts = await readPluginDoctorContracts({
            config: snapshot.sourceConfig,
            surface: "configRepair",
            pluginIds: ["msteams"],
            historicalWebhookListeners: true,
          });
          return contracts.applyCompatibilityMigrations(snapshot.sourceConfig);
        },
      );
      await replaceConfigFile({
        io,
        snapshot,
        nextConfig: migration.config,
        writeOptions: { ...writeOptions, observe: false },
      });
      const saved = JSON.parse(await fs.readFile(configPath, "utf8"));
      expect(saved.channels.msteams).toEqual({ enabled: true, legacyWebhook: { port: 3978 } });
      expect(saved.meta.migrations.webhookListeners.msteams).toEqual([
        ["channels", "msteams", "legacyWebhook"],
      ]);
      expect(await fs.readFile(`${configPath}.bak`, "utf8")).toBe(original);
      expect((await runStartupConfigPreflight({ gateway: true })).snapshot.valid).toBe(true);
    },
  );
});
