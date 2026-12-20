import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PluginInstallRecord } from "../config/types.plugins.js";
import { fetchAuroHubPackageDetail } from "../infra/aurohub-packages.js";
import { sha256Hex } from "../infra/crypto-digest.js";
import {
  captureSqliteDatabaseAdmissions,
  retireSqliteDatabaseAdmissionForPath,
} from "../infra/sqlite-database-admission.js";
import { resetLogger, setLoggerOverride } from "../logging.js";
import { recordInstalledPluginIndexInstallOwner } from "../plugins/installed-plugin-index-install-owner.js";
import { writePersistedInstalledPluginIndex } from "../plugins/installed-plugin-index-store-write.js";
import {
  readPersistedInstalledPluginIndex,
  resolveInstalledPluginIndexStorePath,
} from "../plugins/installed-plugin-index-store.js";
import type { InstalledPluginIndex } from "../plugins/installed-plugin-index.js";
import { pluginCacheExistsSync } from "../plugins/plugin-cache-files.js";
import { clearPluginMetadataLifecycleCaches } from "../plugins/plugin-metadata-lifecycle.js";
import { closeAurotroneStateDatabaseByPathAsync } from "../state/aurotrone-state-db-cache.js";
import { VERSION } from "../version.js";
import { createCurrentIndex } from "./doctor-plugin-registry.test-support.js";
import { runPostUpgradeProbes } from "./doctor-post-upgrade.js";

vi.mock("../version.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../version.js")>()),
  VERSION: "2026.9.4",
}));

vi.mock("../infra/aurohub-packages.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../infra/aurohub-packages.js")>()),
  fetchAuroHubPackageDetail: vi.fn(),
}));

let root: string;
beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "doctor-post-upgrade-"));
  vi.stubEnv("AUROTRONE_STATE_DIR", root);
});
afterEach(async () => {
  vi.restoreAllMocks();
  resetLogger();
  const databasePath = resolveInstalledPluginIndexStorePath({ stateDir: root });
  clearPluginMetadataLifecycleCaches();
  await closeAurotroneStateDatabaseByPathAsync(databasePath);
  retireSqliteDatabaseAdmissionForPath(databasePath);
  await fs.rm(root, { recursive: true, force: true });
  expect(captureSqliteDatabaseAdmissions().map(({ location }) => location)).not.toContain(
    databasePath,
  );
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function writePluginFixture(params: {
  id: string;
  location?: string;
  packageJson?: unknown;
  files?: Record<string, string>;
  includePackageJsonRecord?: boolean;
  manifest?: Record<string, unknown> | false;
  installRecord?: PluginInstallRecord;
  installOwner?: string;
  record?: Partial<InstalledPluginIndex["plugins"][number]>;
}) {
  const pluginDir = path.join(root, params.location ?? "user-plugins", params.id);
  await fs.mkdir(pluginDir, { recursive: true });
  const files = { ...params.files };
  const hasPackageJson = params.packageJson !== undefined;
  if (hasPackageJson) {
    files["package.json"] =
      typeof params.packageJson === "string"
        ? params.packageJson
        : JSON.stringify(params.packageJson);
  }
  const manifestPath = path.join(pluginDir, "aurotrone.plugin.json");
  if (params.manifest !== false) {
    files["aurotrone.plugin.json"] = JSON.stringify(params.manifest ?? { id: params.id });
  }
  for (const [relativePath, contents] of Object.entries(files)) {
    const pathname = path.join(pluginDir, relativePath);
    await fs.mkdir(path.dirname(pathname), { recursive: true });
    await fs.writeFile(pathname, contents, "utf-8");
  }
  await writePersistedInstalledPluginIndex(
    {
      ...createCurrentIndex(),
      plugins: [
        {
          pluginId: params.id,
          rootDir: pluginDir,
          enabled: true,
          origin: "global",
          startup: { sidecar: false, memory: false, agentHarnesses: [] },
          compat: [],
          ...(hasPackageJson && params.includePackageJsonRecord !== false
            ? { packageJson: { path: "package.json", hash: "package-hash" } }
            : {}),
          manifestPath: params.manifest === false ? "" : manifestPath,
          manifestHash: "",
          ...recordInstalledPluginIndexInstallOwner({}, params.installOwner),
          ...params.record,
        },
      ],
      installRecords: params.installRecord ? { [params.id]: params.installRecord } : {},
    },
    { stateDir: root },
  );
  return { manifestPath };
}

function expectFinding(
  report: Awaited<ReturnType<typeof runPostUpgradeProbes>>,
  finding: Record<string, unknown>,
) {
  expect(report.findings).toEqual([expect.objectContaining(finding)]);
}

function packageManifest(name: string, entry = "./dist/index.js") {
  return { name, version: "0.0.1", type: "module", aurotrone: { extensions: [entry] } };
}

it("returns a structured finding when the installed plugin index is missing", async () => {
  const report = await runPostUpgradeProbes();

  expectFinding(report, { level: "error", code: "plugin.index_unavailable" });
});

it("accepts bundled runtime entries compiled into the standalone image", async () => {
  const entryPath = path.join(root, "extensions", "embedded", "index.js");
  vi.stubGlobal(
    "__aurotroneStandaloneIsEmbeddedModule",
    (filename: string) => filename === entryPath,
  );
  await writePluginFixture({
    id: "embedded",
    location: "extensions",
    record: { origin: "bundled" },
    packageJson: packageManifest("embedded", "./index.js"),
  });

  expect((await runPostUpgradeProbes()).findings).toEqual([]);
});

it("rejects embedded runtime entries outside the plugin package", async () => {
  const entryPath = path.join(root, "extensions", "other.js");
  vi.stubGlobal(
    "__aurotroneStandaloneIsEmbeddedModule",
    (filename: string) => filename === entryPath,
  );
  await writePluginFixture({
    id: "embedded",
    location: "extensions",
    record: { origin: "bundled" },
    packageJson: packageManifest("embedded", "../other.js"),
  });

  expectFinding(await runPostUpgradeProbes(), {
    level: "error",
    code: "plugin.entry_unresolved",
    message: expect.stringContaining("escapes plugin directory"),
  });
});

it("reports unreadable plugin packages as structured errors without losing JSON console diagnostics", async () => {
  const stderrSpy = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
  await writePluginFixture({
    id: "broken",
    manifest: false,
    record: { packageJson: { path: "missing-package.json", hash: "package-hash" } },
  });
  setLoggerOverride({ level: "silent", consoleLevel: "info", consoleStyle: "json" });

  const report = await runPostUpgradeProbes();

  expectFinding(report, {
    level: "error",
    code: "plugin.entry_unresolved",
    plugin: "broken",
    entry: "missing-package.json",
    message: expect.stringContaining("aurotrone plugins registry --refresh"),
  });
  const line = stderrSpy.mock.calls.map(([value]) => String(value)).join("");
  expect(JSON.parse(line)).toMatchObject({
    level: "warn",
    message: expect.stringContaining("could not read package.json for broken"),
  });
});

it.each([
  ["non-object manifest", "null", "package.json must contain a JSON object"],
  [
    "invalid extensions",
    JSON.stringify({ name: "broken", aurotrone: { extensions: "./dist/index.js" } }),
    "package.json aurotrone.extensions must be an array",
  ],
])("rejects %s", async (_name, packageJson, message) => {
  vi.spyOn(process.stderr, "write").mockImplementation(() => true);
  await writePluginFixture({ id: "broken", packageJson, manifest: false });
  expectFinding(await runPostUpgradeProbes(), {
    level: "error",
    code: "plugin.entry_unresolved",
    plugin: "broken",
    entry: "package.json",
    message: expect.stringContaining(message),
  });
});

it.each([
  { id: "legacy-package", includePackageJsonRecord: false },
  { id: "ts-packaged", location: "dist/extensions", record: { origin: "bundled" as const } },
])("rejects source-only entries for $id", async (params) => {
  await writePluginFixture({
    ...params,
    packageJson: packageManifest(params.id, "./src/index.ts"),
    files: { "src/index.ts": "export default {};" },
  });
  const report = await runPostUpgradeProbes();
  expect(report.findings.find((f) => f.code === "plugin.entry_unresolved")).toMatchObject({
    level: "error",
    plugin: params.id,
    message: expect.stringMatching(/compiled runtime output/),
  });
});

it("flags a plugin whose manifest hash differs from the installed index", async () => {
  await writePluginFixture({
    id: "drifted",
    packageJson: packageManifest("drifted"),
    files: { "dist/index.js": "export default {};" },
    manifest: { id: "drifted", version: 2 },
    record: { manifestHash: sha256Hex(JSON.stringify({ id: "drifted", version: 1 })) },
  });

  const report = await runPostUpgradeProbes();
  const finding = report.findings.find((f) => f.code === "plugin.manifest_drift");
  expect(finding).toMatchObject({ level: "warn", plugin: "drifted" });
});

describe("runPostUpgradeProbes — plugin.version_drift", () => {
  beforeEach(() => {
    vi.mocked(fetchAuroHubPackageDetail).mockReset();
    vi.mocked(fetchAuroHubPackageDetail).mockResolvedValue({
      package: {
        name: "@aurotrone/whatsapp",
        displayName: "WhatsApp",
        family: "code-plugin",
        channel: "official",
        isOfficial: true,
        createdAt: 0,
        updatedAt: 0,
        latestVersion: "2026.9.3",
        compatibility: { pluginApiRange: ">=2026.9.3", minGatewayVersion: ">=2026.9.3" },
      },
    });
  });

  it.each([
    { channel: "stable", expected: "The registry already serves 2026.9.3", lookup: true },
    { channel: "extended-stable", expected: "No confirmed repair target", lookup: false },
  ] as const)(
    "preserves $channel intent and persisted enablement on a stable host",
    async ({ channel, expected, lookup }) => {
      await writePluginFixture({
        id: "whatsapp",
        installOwner: "whatsapp",
        installRecord: {
          source: "aurohub",
          spec: "aurohub:@aurotrone/whatsapp",
          aurohubPackage: "@aurotrone/whatsapp",
          resolvedVersion: "2026.9.3",
        },
      });

      const report = await runPostUpgradeProbes(channel);

      expectFinding(report, {
        code: "plugin.version_drift",
        level: "warn",
        plugin: "whatsapp",
        message: expect.stringContaining(expected),
      });
      expect(fetchAuroHubPackageDetail).toHaveBeenCalledTimes(lookup ? 1 : 0);
    },
  );

  it.each(["bundled", "config"] as const)(
    "ignores a retained npm version when the selected %s copy is not package-owned",
    async (origin) => {
      await writePluginFixture({
        id: "brave",
        record: { origin },
        installRecord: {
          source: "npm",
          spec: "@aurotrone/brave-plugin",
          resolvedVersion: "2026.9.6",
        },
      });

      expect((await runPostUpgradeProbes()).findings).toEqual([]);
    },
  );

  it("checks an outdated official install against the upgraded core", async () => {
    const id = "whatsapp";
    const version = "2026.7.1";
    await writePluginFixture({
      id,
      installOwner: id,
      record: { origin: "config" },
      packageJson: { name: `@aurotrone/${id}`, version, aurotrone: { extensions: ["./index.js"] } },
      files: { "index.js": "export default {};" },
      installRecord: {
        source: "npm",
        spec: `@aurotrone/${id}@latest`,
        resolvedName: `@aurotrone/${id}`,
        resolvedVersion: version,
      },
    });

    const report = await runPostUpgradeProbes();
    expectFinding(report, {
      code: "plugin.version_drift",
      level: "warn",
      plugin: id,
      message: expect.stringContaining(`aurotrone plugins update ${id}`),
    });
    expect(report.findings[0]?.message).toContain(version);
    expect(report.findings[0]?.message).toContain(VERSION);
  });
});

it("reports a missing required manifest without a hash or changing the index", async () => {
  const id = "manifest-probe";
  const { manifestPath } = await writePluginFixture({ id });
  const before = await readPersistedInstalledPluginIndex({ stateDir: root });
  await fs.unlink(manifestPath);

  const report = await runPostUpgradeProbes();
  expectFinding(report, {
    level: "error",
    code: "plugin.manifest_unavailable",
    plugin: id,
    message: expect.stringContaining(manifestPath),
  });
  expect(report.findings[0]?.message).toContain("Reinstall the plugin");
  expect(report.findings[0]?.message).toContain("aurotrone plugins registry --refresh");
  expect(await readPersistedInstalledPluginIndex({ stateDir: root })).toEqual(before);
});

it.each([true, false])(
  "uses actual Claude file state after cached existence=%s",
  async (existed) => {
    const { manifestPath } = await writePluginFixture({
      id: "claude-transition",
      record: { format: "bundle", bundleFormat: "claude", manifestHash: "derived-bundle-hash" },
    });
    if (!existed) {
      await fs.unlink(manifestPath);
    }
    expect(pluginCacheExistsSync(manifestPath)).toBe(existed);
    if (existed) {
      await fs.unlink(manifestPath);
    } else {
      await fs.mkdir(manifestPath);
    }
    const report = await runPostUpgradeProbes();
    expect(report.findings).toEqual(
      existed
        ? []
        : [
            expect.objectContaining({
              level: "error",
              code: "plugin.manifest_unavailable",
              plugin: "claude-transition",
              message: expect.stringContaining(manifestPath),
            }),
          ],
    );
  },
);
