import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { writeAurotroneConfig } from "../config/test-helpers.js";
import { runSessionTranscriptsHealth } from "../flows/doctor-health-contribution-runners.state.js";
import { prepareLivePluginDoctorStateMigrationInventory as resolveMigrations } from "../plugins/doctor-contract-preparation.js";
import { clearPluginDoctorContractRegistryCache } from "../plugins/doctor-contract-registry.test-fixtures.js";
import {
  readPersistedInstalledPluginIndexInstallRecordsAsync as readInstallRecords,
  writePersistedInstalledPluginIndexInstallRecordsWithLease as writeInstallRecords,
} from "../plugins/installed-plugin-index-records.js";
import { withPluginLifecycleLease } from "../plugins/plugin-lifecycle-lease.js";
import { closeAurotroneAgentDatabasesForTest } from "../state/aurotrone-agent-db.js";
import { closeAurotroneStateDatabaseForTest } from "../state/aurotrone-state-db.js";
import { withEnvAsync } from "../test-utils/env.js";
import { prepareDoctorContext } from "./doctor-config-flow.test-support.js";
import { useDoctorConfigPreflightHome } from "./doctor-config-preflight.test-support.js";
import * as pluginInstalls from "./doctor/shared/missing-configured-plugin-install.js";

const withHome = useDoctorConfigPreflightHome();
afterEach(() => {
  vi.restoreAllMocks();
  clearPluginDoctorContractRegistryCache();
  closeAurotroneAgentDatabasesForTest();
  closeAurotroneStateDatabaseForTest();
});

it.each([false, true])(
  "plans newly installed session owners after preflight (existing owner: %s)",
  (existingOwner) =>
    withHome(async (home) => {
      const bundledRoot = path.join(home, "bundled");
      const stateDir = path.join(home, ".aurotrone");
      const writePlugin = (pluginId: string) => {
        const root = path.join(bundledRoot, pluginId);
        const markerPath = path.join(stateDir, `${pluginId}-migrated`);
        const action = { id: "session-state", phase: "after-session-repair", doctorOnly: true };
        fs.mkdirSync(root, { recursive: true });
        const files = {
          "package.json": JSON.stringify({ aurotrone: { extensions: ["./index.cjs"] } }),
          "aurotrone.plugin.json": JSON.stringify({
            id: pluginId,
            configSchema: {},
            doctorContract: { stateMigrations: [action] },
          }),
          "index.cjs": "throw new Error('runtime must stay unloaded');\n",
          "doctor-contract-api.cjs": `const fs = require("node:fs");
module.exports = { stateMigrations: [{
  ...${JSON.stringify(action)}, label: ${JSON.stringify(pluginId)},
  detectLegacyState: () => fs.existsSync(${JSON.stringify(markerPath)}) ? null : { preview: ["pending"] },
  migrateLegacyState: () => {
    fs.writeFileSync(${JSON.stringify(markerPath)}, "migrated");
    return { changes: [${JSON.stringify(`migrated ${pluginId}`)}], warnings: [] };
  },
}] };\n`,
        };
        for (const [name, content] of Object.entries(files)) {
          fs.writeFileSync(path.join(root, name), content);
        }
      };
      const pluginIds = [...(existingOwner ? ["early-owner"] : []), "late-owner"];
      if (existingOwner) {
        writePlugin("early-owner");
      }
      const fixtureEnv = {
        AUROTRONE_UPDATE_IN_PROGRESS: undefined,
        AUROTRONE_UPDATE_POST_CORE_CONVERGENCE: undefined,
        AUROTRONE_UPDATE_DEFER_CONFIGURED_PLUGIN_INSTALL_REPAIR: undefined,
        AUROTRONE_UPDATE_PARENT_SUPPORTS_DOCTOR_CONFIG_WRITE: undefined,
        AUROTRONE_DISABLE_BUNDLED_PLUGINS: undefined,
        AUROTRONE_BUNDLED_PLUGINS_DIR: bundledRoot,
        AUROTRONE_TEST_TRUST_BUNDLED_PLUGINS_DIR: "1",
      };
      await withEnvAsync(fixtureEnv, async () => {
        const configPath = await writeAurotroneConfig(home, {
          gateway: { mode: "local" },
          agents: { entries: { main: { workspace: path.join(home, "workspace") } } },
          plugins: { allow: pluginIds },
        });
        vi.spyOn(pluginInstalls, "repairMissingConfiguredPluginInstalls").mockImplementationOnce(
          async ({ cfg, env, beforePersistentEffect }) => {
            await resolveMigrations({ config: cfg, env: env ?? process.env });
            return await withPluginLifecycleLease({ env }, async (lease) => {
              const indexOptions = { config: cfg, env, filePath: lease.databasePath, lease };
              const records = (await readInstallRecords(indexOptions)) ?? {};
              await beforePersistentEffect?.();
              lease.assertOwned();
              writePlugin("late-owner");
              await writeInstallRecords(records, indexOptions);
              return {
                changes: ["Installed late-owner."],
                warnings: [],
                pluginInventoryChanged: true,
                records,
              };
            });
          },
        );

        await using ctx = await prepareDoctorContext(configPath);
        const markers = pluginIds.map((id) => path.join(stateDir, `${id}-migrated`));
        expect(markers.map((file) => fs.existsSync(file))).toEqual(pluginIds.map(() => false));
        assert.ok(ctx.runWithPluginMetadataSnapshot);
        await ctx.runWithPluginMetadataSnapshot({ config: ctx.cfg }, () =>
          runSessionTranscriptsHealth(ctx),
        );
        const receipt = ctx.configResult.stateMigrationStepReceipts?.at(-1);
        expect(receipt?.outcome).toBe("completed");
        expect(receipt?.changes).toEqual(pluginIds.map((pluginId) => `migrated ${pluginId}`));
        expect(receipt?.warnings).toEqual([]);
        expect(markers.map((file) => fs.readFileSync(file, "utf8"))).toEqual(
          pluginIds.map(() => "migrated"),
        );
      });
    }),
);
