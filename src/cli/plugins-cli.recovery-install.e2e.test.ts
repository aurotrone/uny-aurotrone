import fs from "node:fs/promises";
import type { Server } from "node:http";
import path from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { runNodeScript } from "../../test/helpers/run-node-script.js";
import { useAutoCleanupTempDirTracker } from "../../test/helpers/temp-dir.js";
import type { AurotroneConfig } from "../config/types.aurotrone.js";
import {
  clearLoadInstalledPluginIndexInstallRecordsCache,
  readPersistedInstalledPluginIndexInstallRecordsAsync,
} from "../plugins/installed-plugin-index-records.js";
import { seedInstalledPluginIndex } from "../plugins/test-helpers/installed-plugin-index.js";
import { packPlugins, startStaticRegistry } from "../plugins/test-helpers/npm-registry-fixtures.js";
import { closeAurotroneStateDatabaseAsync } from "../state/aurotrone-state-db.js";
import {
  startAuroHubPackageFixture,
  type AuroHubFixtureOptions,
} from "./aurohub-package.test-support.js";

const PACKAGE = "@aurotrone/brave-plugin";
const VERSION = "1.0.0";
const PLUGIN = "brave";
const PAYLOAD = "export default function register() {}\n";
const readText = (file: string) => fs.readFile(file, "utf8");
const tempDirs = useAutoCleanupTempDirTracker((cleanup) =>
  afterEach(async () => {
    await closeAurotroneStateDatabaseAsync();
    vi.unstubAllEnvs();
    cleanup();
  }),
);

async function startAuroHubFixture(
  packageDir: string,
  options: Partial<AuroHubFixtureOptions> = {},
) {
  const files: Record<string, Buffer> = {};
  for (const file of ["package.json", "aurotrone.plugin.json", "dist/index.js"]) {
    files[file] = await fs.readFile(path.join(packageDir, file));
  }
  return startAuroHubPackageFixture({
    name: PACKAGE,
    id: PLUGIN,
    version: VERSION,
    files,
    ...options,
  });
}

async function readRecords(stateDir: string) {
  clearLoadInstalledPluginIndexInstallRecordsCache();
  const records = await readPersistedInstalledPluginIndexInstallRecordsAsync({ stateDir });
  await closeAurotroneStateDatabaseAsync();
  return records;
}

type Scenario = {
  spec: string;
  source: string | null;
  valid?: boolean;
  unbundled?: boolean;
  repeat?: boolean;
  error?: string;
  downloaded?: boolean;
  options?: Partial<AuroHubFixtureOptions>;
};
function remoteScenario(options: Partial<AuroHubFixtureOptions> = {}, error?: string): Scenario {
  return {
    spec: `aurohub:${PACKAGE}@${VERSION}`,
    source: error ? null : "aurohub",
    valid: true,
    options,
    error,
  };
}
const scenarios: Scenario[] = [
  { spec: `${PACKAGE}@${VERSION}`, source: null },
  { spec: `aurohub:${PACKAGE}@${VERSION}`, source: null },
  { spec: `npm:${PACKAGE}@${VERSION}`, source: "npm" },
  { spec: PLUGIN, source: "path" },
  { spec: PLUGIN, source: "npm", unbundled: true },
  { ...remoteScenario(), spec: `${PACKAGE}@${VERSION}`, repeat: true },
  remoteScenario({ telemetryStatus: 503 }),
  remoteScenario(
    { packageCompatibility: { pluginApiRange: ">=9999.0.0" }, artifactCompatibility: null },
    "requires plugin API >=9999.0.0",
  ),
  remoteScenario(
    { artifactCompatibility: { minGatewayVersion: "9999.0.0" } },
    "requires Aurotrone >=9999.0.0",
  ),
  {
    ...remoteScenario({ artifactSha256: "0".repeat(64) }, "AuroHub archive integrity mismatch"),
    downloaded: true,
  },
];

async function verifyInstalls(cases: Scenario[]) {
  const root = tempDirs.make("aurotrone-recovery-install-e2e-");
  const catalogRequestsPath = path.join(root, "catalog-requests.jsonl");
  const offlineCatalogBootstrap = path.join(root, "offline-catalog.mjs");
  await fs.writeFile(
    offlineCatalogBootstrap,
    `
    import { appendFileSync } from "node:fs";
    const fetch = globalThis.fetch;
    globalThis.fetch = async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : input);
      if (url.href === "https://aurohub.ai/v1/feeds/plugins") {
        appendFileSync(${JSON.stringify(catalogRequestsPath)}, JSON.stringify(url.href) + "\\n");
        throw new Error("Synthetic hosted catalog transport outage");
      }
      if (url.hostname !== "127.0.0.1") {
        throw new Error("Unexpected non-loopback fixture request: " + url.href);
      }
      return fetch(input, init);
    };
    // fetch-guard preserves test transports instead of replacing them with its pinned dispatcher.
    globalThis.fetch.mock = {};
  `,
  );
  const npmrc = path.join(root, "npmrc");
  const globalNpmrc = path.join(root, "global.npmrc");
  await Promise.all([fs.writeFile(npmrc, ""), fs.writeFile(globalNpmrc, "")]);
  for (const name of ["NPM_CONFIG_USERCONFIG", "npm_config_userconfig"]) {
    vi.stubEnv(name, npmrc);
  }
  for (const name of ["NPM_CONFIG_GLOBALCONFIG", "npm_config_globalconfig"]) {
    vi.stubEnv(name, globalNpmrc);
  }
  const versions = await packPlugins(root, [
    {
      packageName: PACKAGE,
      pluginId: PLUGIN,
      version: VERSION,
      indexJs: PAYLOAD,
      manifest: {
        channels: [PLUGIN],
        channelConfigs: { [PLUGIN]: { schema: { type: "object" } } },
      },
      aurotrone: {
        extensions: ["./dist/index.js"],
        install: { allowInvalidConfigRecovery: true },
      },
    },
  ]);
  const bundledDir = path.join(root, "bundled");
  const packageDir = path.join(bundledDir, PLUGIN);
  await fs.mkdir(bundledDir);
  await fs.rename(path.join(root, `package-${PACKAGE}-${VERSION}`), packageDir);
  const npmServers: Server[] = [];
  const npmUrl = await startStaticRegistry(
    [{ packageName: PACKAGE, latest: VERSION, versions }],
    npmServers,
  );
  const npmRequests: string[] = [];
  npmServers[0]!.on("request", (request) => npmRequests.push(`${request.method} ${request.url}`));
  const aurohubs: Awaited<ReturnType<typeof startAuroHubFixture>>[] = [];

  try {
    for (const [index, scenario] of cases.entries()) {
      const aurohub = await startAuroHubFixture(packageDir, scenario.options);
      aurohubs.push(aurohub);
      const stateDir = path.join(root, `state-${index}`);
      const oldPluginPath = path.join(stateDir, "previous-plugin");
      const configPath = path.join(stateDir, "aurotrone.json");
      const config: AurotroneConfig = scenario.valid
        ? {}
        : {
            channels: { [PLUGIN]: { fixtureToken: 123 } },
            plugins: {
              entries: { [PLUGIN]: { enabled: false, config: { marker: "preserve" } } },
            },
          };
      await fs.mkdir(stateDir);
      const originalConfig = `${JSON.stringify(config, null, 2)}\n`;
      await fs.writeFile(configPath, originalConfig);
      await fs.cp(packageDir, oldPluginPath, { recursive: true });
      const oldManifestPath = path.join(oldPluginPath, "aurotrone.plugin.json");
      const oldManifest = JSON.parse(await fs.readFile(oldManifestPath, "utf8"));
      if (!scenario.valid) {
        oldManifest.channelConfigs[PLUGIN].schema = {
          type: "object",
          properties: { fixtureToken: { type: "string" } },
        };
      }
      await fs.writeFile(oldManifestPath, JSON.stringify(oldManifest));
      const originalRecord = {
        source: "path" as const,
        sourcePath: oldPluginPath,
        installPath: oldPluginPath,
      };
      const env = {
        ...process.env,
        AUROTRONE_STATE_DIR: stateDir,
        AUROTRONE_TEST_RUNTIME_LOG: "1",
        AUROTRONE_CONFIG_PATH: configPath,
        AUROTRONE_AUROHUB_URL: aurohub.url,
        AUROTRONE_BUNDLED_PLUGINS_DIR: bundledDir,
        AUROTRONE_TEST_TRUST_BUNDLED_PLUGINS_DIR: "1",
        AUROTRONE_DISABLE_BUNDLED_PLUGINS: scenario.unbundled || scenario.valid ? "1" : "0",
        AUROHUB_TOKEN: "synthetic-fixture-token",
        AUROHUB_DISABLE_TELEMETRY: scenario.valid ? "" : "1",
        AURODHUB_DISABLE_TELEMETRY: scenario.valid ? "" : "1",
        NPM_CONFIG_REGISTRY: npmUrl,
        npm_config_registry: npmUrl,
        NPM_CONFIG_CACHE: path.join(stateDir, "npm-cache"),
        npm_config_cache: path.join(stateDir, "npm-cache"),
      };
      const cliEntry = scenario.unbundled
        ? ["--import", offlineCatalogBootstrap, "aurotrone.mjs"]
        : ["aurotrone.mjs"];
      const run = async (...args: string[]) => {
        const result = await runNodeScript([...cliEntry, ...args], env, 30_000, {
          cwd: process.cwd(),
        });
        const output = `${result.stdout}\n${result.stderr}`;
        expect(result.error, output).toBeUndefined();
        return { ...result, output };
      };
      if (!scenario.valid) {
        await seedInstalledPluginIndex({ [PLUGIN]: originalRecord }, { stateDir, config, env });
      }
      await closeAurotroneStateDatabaseAsync();
      const beforeRecords = await readRecords(stateDir);
      const validation = await run("config", "validate", "--json");
      if (!scenario.valid) {
        expect(validation.status, validation.output).not.toBe(0);
        expect(validation.output).toContain(`invalid config for plugin ${PLUGIN}:`);
      } else {
        expect(validation.status, validation.output).toBe(0);
      }
      const npmRoot = path.join(stateDir, "npm");
      await fs.mkdir(npmRoot, { recursive: true });
      const sentinel = path.join(npmRoot, "untouched.txt");
      await fs.writeFile(sentinel, "existing payload stays intact\n");
      await fs.writeFile(catalogRequestsPath, "");
      npmRequests.length = 0;
      aurohub.requests.length = 0;
      const result = await run(
        "plugins",
        "install",
        scenario.spec,
        ...(scenario.valid ? [] : ["--force", "--no-enable"]),
        "--accept-capabilities",
      );
      const { output } = result;
      const records = await readRecords(stateDir);
      const catalogRequests = (await readText(catalogRequestsPath)).split("\n").filter(Boolean);
      expect(await readText(sentinel)).toBe("existing payload stays intact\n");
      if (scenario.source === null) {
        expect(result.status, output).not.toBe(0);
        expect(output).toContain(scenario.error ?? `invalid config for plugin ${PLUGIN}:`);
        expect(npmRequests, scenario.spec).toEqual([]);
        if (!scenario.valid) {
          expect(aurohub.requests, scenario.spec).toEqual([]);
        } else {
          const download = `GET /api/v1/packages/${encodeURIComponent(PACKAGE)}/download`;
          if (scenario.downloaded) {
            expect(aurohub.requests).toContain(download);
          } else {
            expect(aurohub.requests).not.toContain(download);
            expect(aurohub.requests).not.toContain(
              `GET /api/v1/packages/${encodeURIComponent(PACKAGE)}/versions/${VERSION}/security`,
            );
          }
        }
        expect(aurohub.telemetry).toEqual([]);
        expect(await readText(configPath)).toBe(originalConfig);
        expect(records).toEqual(beforeRecords);
        expect(await fs.readdir(npmRoot)).toEqual(["untouched.txt"]);
        expect(await readText(oldManifestPath)).toBe(JSON.stringify(oldManifest));
        expect(await readText(path.join(oldPluginPath, "dist/index.js"))).toBe(PAYLOAD);
        await expect(fs.access(path.join(stateDir, "extensions"))).rejects.toHaveProperty(
          "code",
          "ENOENT",
        );
        continue;
      }
      if (scenario.unbundled) {
        expect(catalogRequests).toContain('"https://aurohub.ai/v1/feeds/plugins"');
      }
      expect(result.status, output).toBe(0);
      const persistedConfig = JSON.parse(await readText(configPath)) as AurotroneConfig;
      if (!scenario.valid) {
        expect(persistedConfig.channels).toEqual(config.channels);
        expect(persistedConfig.plugins?.entries?.[PLUGIN]).toEqual(
          config.plugins?.entries?.[PLUGIN],
        );
      }
      expect(records?.[PLUGIN], output).toMatchObject({ source: scenario.source });
      const installPath = records?.[PLUGIN]?.installPath;
      expect(installPath).toBeTruthy();
      expect(installPath).not.toBe(oldPluginPath);
      expect(await readText(path.join(installPath!, "dist/index.js"))).toBe(PAYLOAD);
      if (scenario.source === "npm") {
        expect(npmRequests.some((request) => request.includes("/-/"))).toBe(true);
        expect(aurohub.requests).toEqual([]);
      } else if (scenario.source === "aurohub") {
        expect(aurohub.requests).toContain(
          `GET /api/v1/packages/${encodeURIComponent(PACKAGE)}/download`,
        );
        expect(npmRequests).toEqual([]);
        expect(records?.[PLUGIN]).toMatchObject({
          source: "aurohub",
          aurohubPackage: PACKAGE,
          version: VERSION,
        });
        expect(aurohub.requests).toContain(
          `GET /api/v1/packages/${encodeURIComponent(PACKAGE)}/versions/${VERSION}/security`,
        );
        const event = { event: "plugin_install", packageName: PACKAGE, version: VERSION };
        expect(aurohub.telemetry).toEqual([event]);
        if (scenario.repeat) {
          const repeat = await run(
            "plugins",
            "install",
            `aurohub:${PACKAGE}@${VERSION}`,
            "--force",
            "--accept-capabilities",
          );
          expect(repeat.status, repeat.output).toBe(0);
          expect(aurohub.telemetry).toEqual([event, event]);
        }
      } else {
        expect(npmRequests).toEqual([]);
        expect(aurohub.requests).toEqual([]);
      }
      const repairedValidation = await run("config", "validate", "--json");
      expect(repairedValidation.status, repairedValidation.output).toBe(0);
      expect(JSON.parse(repairedValidation.stdout)).toMatchObject({ valid: true });
    }
  } finally {
    for (const aurohub of aurohubs) {
      await aurohub.close();
    }
    for (const server of npmServers) {
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
      });
    }
  }
}

it("confines invalid-config recovery to npm catalog and canonical-ID owners through CLI persistence", async () => {
  await verifyInstalls(scenarios.slice(0, 5));
}, 120_000);

it("reports fresh AuroHub installs and repeat updates after persistence", async () => {
  await verifyInstalls([scenarios[5]!]);
}, 60_000);

it.each(scenarios.slice(6))(
  "keeps AuroHub install failure isolated: %j",
  async (scenario) => {
    await verifyInstalls([scenario]);
  },
  30_000,
);
