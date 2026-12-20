import os from "node:os";
import path from "node:path";
import { afterEach, beforeAll, beforeEach, expect, vi } from "vitest";
import type { AurotroneConfig } from "../../../config/types.js";
import { resolveRegistryUpdateChannel } from "../../../infra/update-channels.js";
import type * as DoctorContractRegistry from "../../../plugins/doctor-contract-registry.js";
import { createPluginDoctorConfigContractsFixture } from "../../../plugins/doctor-contract-registry.test-fixtures.js";
import { resolveAuroHubInstallSpecsForUpdateChannel } from "../../../plugins/install-channel-specs.js";
import { createPluginMetadataSnapshotFixture } from "../../../plugins/plugin-metadata.test-support.js";
import { resolveAurotroneStateSqlitePath } from "../../../state/aurotrone-state-db.paths.js";
import { mockCall } from "../../../test-utils/mock-call-assertions.js";
import { VERSION } from "../../../version.js";
import type { openaiPolicySurface } from "./missing-configured-plugin-install.fixtures.test-support.js";
import {
  brokenPluginSnapshot,
  installedRecords,
  officialWebSearchPluginEntry,
  setupPluginInstallTestState,
  successfulInstall,
} from "./missing-configured-plugin-install.test-helpers.js";
export { expectObjectFields as expectRecordFields } from "../../../test-utils/mock-call-assertions.js";

export function expectedNpmInstallSpec(spec: string): string {
  return resolveRegistryUpdateChannel({ currentVersion: VERSION }) === "beta"
    ? `${spec}@${VERSION}`
    : spec;
}

export async function expectedAuroHubInstallSpec(spec: string): Promise<string> {
  const specs = await resolveAuroHubInstallSpecsForUpdateChannel({
    spec,
    updateChannel: resolveRegistryUpdateChannel({ currentVersion: VERSION }),
  });
  return specs.installSpec;
}

export function expectedCodexInstallSpec(): string {
  return `@aurotrone/codex@${VERSION}`;
}

export function mockNpmRegistryTags(tags: { beta?: string; latest: string }): void {
  mocks.resolveNpmSpecMetadata.mockImplementation(async ({ spec }: { spec: string }) => {
    const selectorIndex = spec.lastIndexOf("@");
    const name = spec.slice(0, selectorIndex);
    const tag = spec.slice(selectorIndex + 1);
    const version = tag === "beta" ? tags.beta : tags.latest;
    return version
      ? { ok: true, metadata: { name, version, resolvedSpec: `${name}@${version}` } }
      : { ok: false, error: `No ${tag} release for ${name}.` };
  });
}

export function mockCallArg(mock: ReturnType<typeof vi.fn>, callIndex = 0, argIndex = 0) {
  return mockCall(mock, callIndex)[argIndex];
}

export function expectedIndexWriteOptions(config: unknown, env: NodeJS.ProcessEnv) {
  const databasePath = resolveAurotroneStateSqlitePath(env);
  return {
    config,
    env,
    filePath: databasePath,
    lease: expect.objectContaining({
      databasePath,
      assertOwned: expect.any(Function),
      assertCurrent: expect.any(Function),
      stateLease: expect.objectContaining({ assertCurrent: expect.any(Function) }),
    }),
  };
}

const catalogMocks = vi.hoisted(() => ({
  listOfficialExternalChannelEnvVars: vi.fn(() => []),
  listOfficialExternalPluginCatalogEntries: vi.fn(),
  getOfficialExternalPluginCatalogManifest: vi.fn(
    (entry: { aurotrone?: unknown }) => entry.aurotrone,
  ),
  resolveOfficialExternalPluginId: vi.fn((entry: { id?: string }) => entry.id),
  resolveOfficialExternalPluginInstall: vi.fn(
    (entry: { install?: unknown }) => entry.install ?? null,
  ),
  resolveOfficialExternalPluginLabel: vi.fn(
    (entry: { label?: string; id?: string }) => entry.label ?? entry.id ?? "plugin",
  ),
  resolveOfficialExternalProviderContractPluginIds: vi.fn(),
  resolveOfficialExternalProviderPluginIds: vi.fn(),
  resolveOfficialExternalProviderPluginIdsForEnv: vi.fn(),
  resolveOfficialExternalWebProviderContractPluginIdsForEnv: vi.fn(),
}));
const installPathMocks = vi.hoisted(() => ({
  resolveDefaultPluginExtensionsDir: vi.fn(() => "/tmp/aurotrone-plugins"),
  resolveDefaultPluginNpmDir: vi.fn(() => "/tmp/aurotrone-npm"),
  resolvePluginNpmProjectsDir: vi.fn((npmDir = "/tmp/aurotrone-npm") =>
    path.join(npmDir, "projects"),
  ),
  resolvePluginNpmPackageDir: vi.fn(
    ({ npmDir, packageName }: { npmDir?: string; packageName: string }) =>
      path.join(
        npmDir ?? "/tmp/aurotrone-npm",
        "projects",
        packageName.replace(/[^a-zA-Z0-9._-]+/g, "-"),
        "node_modules",
        ...packageName.split("/"),
      ),
  ),
  resolvePluginInstallDir: vi.fn(
    (pluginId: string, extensionsDir = "/tmp/aurotrone-plugins") => `${extensionsDir}/${pluginId}`,
  ),
  validatePluginId: vi.fn(() => null),
}));
const mocks = vi.hoisted(() => ({
  ...catalogMocks,
  ...installPathMocks,
  installPluginFromAuroHub: vi.fn(),
  installPluginFromNpmSpec: vi.fn(),
  listChannelPluginCatalogEntries: vi.fn(),
  loadPluginManifestRegistryCore: vi.fn(),
  loadInstalledPluginIndexInstallRecords: vi.fn(),
  loadPluginMetadataSnapshot: vi.fn(),
  resolveDirectBundledProviderPolicySurface: vi.fn<typeof openaiPolicySurface>(),
  resolveProviderInstallCatalogEntries: vi.fn(),
  resolveNpmSpecMetadata: vi.fn(),
  updateNpmInstalledPlugins: vi.fn(),
  writePersistedInstalledPluginIndexInstallRecordsWithLease:
    vi.fn<
      typeof import("../../../plugins/installed-plugin-index-records.js").writePersistedInstalledPluginIndexInstallRecordsWithLease
    >(),
}));

export const { testEnv, tempDirs } = await setupPluginInstallTestState();

const prepareManagedPluginArtifactConsentHandler = vi.hoisted(() =>
  vi.fn<
    typeof import("../../../plugins/capability-consent.js").prepareManagedPluginArtifactConsentHandler
  >(),
);
vi.mock("../../../plugins/capability-consent.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../plugins/capability-consent.js")>()),
  prepareManagedPluginArtifactConsentHandler,
}));

export function mockCurrentBundledPlugin(
  pluginId: string,
  packageName: string,
  rootDir = `/tmp/bundled/${pluginId}`,
): void {
  mocks.loadPluginManifestRegistryCore.mockReturnValue({
    plugins: [{ id: pluginId, origin: "bundled", packageName, rootDir }],
    diagnostics: [],
  });
}

export async function repairConfiguredPlugins(
  cfg: AurotroneConfig,
  env: Record<string, string | undefined> = {},
) {
  const { repairMissingConfiguredPluginInstalls } =
    await import("./missing-configured-plugin-install.js");
  return repairMissingConfiguredPluginInstalls({ cfg, env: { ...testEnv, ...env } });
}

export async function useRealInstallIndexWrites() {
  const { writePersistedInstalledPluginIndexInstallRecordsWithLease: write } =
    await vi.importActual<typeof import("../../../plugins/installed-plugin-index-records.js")>(
      "../../../plugins/installed-plugin-index-records.js",
    );
  mocks.writePersistedInstalledPluginIndexInstallRecordsWithLease.mockImplementation(
    (records, options) => write(records, { ...options, candidates: [] }),
  );
}

export function useManifestCatalogResolvers(): void {
  mocks.resolveOfficialExternalPluginId.mockImplementation(
    (entry: { id?: string; aurotrone?: { plugin?: { id?: string } } }) =>
      entry.aurotrone?.plugin?.id ?? entry.id,
  );
  mocks.resolveOfficialExternalPluginInstall.mockImplementation(
    (entry: { install?: unknown; aurotrone?: { install?: unknown } }) =>
      entry.aurotrone?.install ?? entry.install ?? null,
  );
  mocks.resolveOfficialExternalPluginLabel.mockImplementation(
    (entry: { label?: string; aurotrone?: { plugin?: { label?: string } } }) =>
      entry.aurotrone?.plugin?.label ?? entry.label ?? "plugin",
  );
}

export function mockBrokenBraveInstall(
  installDir: string,
  recordOverrides: Record<string, unknown>,
): Record<string, Record<string, unknown>> {
  const records = installedRecords("brave", { installPath: installDir, ...recordOverrides });
  mocks.loadInstalledPluginIndexInstallRecords.mockResolvedValue(records);
  mocks.loadPluginMetadataSnapshot.mockReturnValue(brokenPluginSnapshot("brave", installDir));
  mocks.listOfficialExternalPluginCatalogEntries.mockReturnValue([
    officialWebSearchPluginEntry({
      id: "brave",
      npmSpec: "@aurotrone/brave-plugin",
      envVar: "BRAVE_API_KEY",
      label: "Brave",
      providerLabel: "Brave Search",
    }),
  ]);
  return records;
}

type TestCatalogEntry = {
  id?: string;
  aurotrone?: {
    plugin?: { id?: string };
    contracts?: Record<string, unknown>;
    providers?: Array<{ id?: string; aliases?: string[] }>;
  };
};

function catalogPluginIds(
  providerIds: ReadonlySet<string>,
  ownedIds: (entry: TestCatalogEntry) => unknown,
) {
  const configured = new Set([...providerIds].map((id) => id.trim().toLowerCase()));
  const entries = mocks.listOfficialExternalPluginCatalogEntries.getMockImplementation()?.();
  if (!Array.isArray(entries)) {
    return [];
  }
  return entries.flatMap((entry) => {
    if (!entry || typeof entry !== "object") {
      return [];
    }
    const candidate = entry as TestCatalogEntry;
    const id = candidate.aurotrone?.plugin?.id ?? candidate.id;
    const providers = ownedIds(candidate);
    return id &&
      Array.isArray(providers) &&
      providers.some(
        (provider) => typeof provider === "string" && configured.has(provider.trim().toLowerCase()),
      )
      ? [id]
      : [];
  });
}

vi.mock("../../../channels/plugins/catalog.js", () => ({
  listRawChannelPluginCatalogEntries: mocks.listChannelPluginCatalogEntries,
}));

vi.mock("../../../plugins/installed-plugin-index-records.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../plugins/installed-plugin-index-records.js")>()),
  loadInstalledPluginIndexInstallRecords: mocks.loadInstalledPluginIndexInstallRecords,
  writePersistedInstalledPluginIndexInstallRecordsWithLease:
    mocks.writePersistedInstalledPluginIndexInstallRecordsWithLease,
}));

vi.mock("../../../plugins/manifest-registry.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../plugins/manifest-registry.js")>();
  return {
    ...actual,
    loadPluginManifestRegistryCore: (
      params: Parameters<typeof actual.loadPluginManifestRegistryCore>[0],
    ) => {
      return params?.candidates !== undefined ||
        params?.discovery !== undefined ||
        !params?.installRecords ||
        Object.keys(params.installRecords).length > 0
        ? actual.loadPluginManifestRegistryCore(params)
        : mocks.loadPluginManifestRegistryCore(params);
    },
  };
});

// mock-isolation: resolve installs into the fixture's private plugin roots.
vi.mock("../../../plugins/install-paths.js", () => installPathMocks);

vi.mock("../../../plugins/install.js", () => ({
  installPluginFromNpmSpec: mocks.installPluginFromNpmSpec,
}));

vi.mock("../../../infra/install-source-utils.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../infra/install-source-utils.js")>()),
  resolveNpmSpecMetadata: mocks.resolveNpmSpecMetadata,
}));

// mock-isolation: beta-channel tag selection reads AuroHub; offline keeps the @beta attempt.
vi.mock("../../../infra/aurohub-packages.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../infra/aurohub-packages.js")>()),
  fetchAuroHubPackageDetail: async () => {
    throw new Error("offline");
  },
}));
vi.mock("../../../plugins/aurohub.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../plugins/aurohub.js")>()),
  installPluginFromAuroHub: mocks.installPluginFromAuroHub,
}));

vi.mock("../../../plugins/plugin-metadata-snapshot.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../plugins/plugin-metadata-snapshot.js")>()),
  loadPluginMetadataSnapshot: mocks.loadPluginMetadataSnapshot,
  resolvePluginMetadataSnapshot: mocks.loadPluginMetadataSnapshot,
}));

vi.mock("../../../plugins/manifest-contract-eligibility.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../plugins/manifest-contract-eligibility.js")>()),
  loadManifestMetadataSnapshot: () => ({
    ...mocks.loadPluginMetadataSnapshot(),
    index: createPluginMetadataSnapshotFixture(mocks.loadPluginManifestRegistryCore()).index,
  }),
}));

vi.mock("../../../plugins/official-external-plugin-catalog.js", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("../../../plugins/official-external-plugin-catalog.js")
  >()),
  ...catalogMocks,
}));

vi.mock("../../../plugins/provider-install-catalog.js", () => ({
  resolveProviderInstallCatalogEntries: mocks.resolveProviderInstallCatalogEntries,
}));

vi.mock("../../../plugins/provider-policy-surface.js", async (importOriginal) => {
  const { openaiPolicySurface } =
    await import("./missing-configured-plugin-install.fixtures.test-support.js");
  mocks.resolveDirectBundledProviderPolicySurface.mockImplementation(openaiPolicySurface);
  return {
    ...(await importOriginal<typeof import("../../../plugins/provider-policy-surface.js")>()),
    resolveDirectBundledProviderPolicySurface: mocks.resolveDirectBundledProviderPolicySurface,
  };
});

vi.mock("../../../plugins/doctor-contract-registry.js", async (importOriginal) => {
  const actual = await importOriginal<typeof DoctorContractRegistry>();
  return {
    ...actual,
    readPluginDoctorContracts: async (
      params: Parameters<typeof actual.readPluginDoctorContracts>[0],
    ) =>
      params.surface === "configRepair"
        ? createPluginDoctorConfigContractsFixture()
        : actual.readPluginDoctorContracts(params),
  };
});

vi.mock("../../../plugins/update.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../plugins/update.js")>()),
  updateNpmInstalledPlugins: mocks.updateNpmInstalledPlugins,
}));

export function setupPluginInstallSuite() {
  beforeAll(() => import("./missing-configured-plugin-install.js"));

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.writePersistedInstalledPluginIndexInstallRecordsWithLease.mockReset();
    mockNpmRegistryTags({ beta: VERSION, latest: VERSION });
    vi.spyOn(os, "homedir").mockReturnValue(tempDirs.make("aurotrone-doctor-home-"));
    prepareManagedPluginArtifactConsentHandler.mockResolvedValue({
      onPluginArtifactAccept: async () => {},
      onBeforePluginArtifactCommit: async () => {},
      applyAcceptedSurface: (_pluginId, record) => record,
    });
    mocks.loadPluginMetadataSnapshot.mockReturnValue({ plugins: [], diagnostics: [] });
    mocks.loadPluginManifestRegistryCore.mockReturnValue({ plugins: [], diagnostics: [] });
    mocks.loadInstalledPluginIndexInstallRecords.mockResolvedValue({});
    mocks.listChannelPluginCatalogEntries.mockReturnValue([]);
    mocks.listOfficialExternalPluginCatalogEntries.mockReturnValue([]);
    mocks.resolveDefaultPluginExtensionsDir.mockReturnValue("/tmp/aurotrone-plugins");
    mocks.resolveDefaultPluginNpmDir.mockReturnValue("/tmp/aurotrone-npm");
    mocks.resolveProviderInstallCatalogEntries.mockReturnValue([]);
    mocks.resolveOfficialExternalProviderPluginIdsForEnv.mockReturnValue([]);
    mocks.resolveOfficialExternalWebProviderContractPluginIdsForEnv.mockReturnValue([]);
    mocks.resolveOfficialExternalProviderContractPluginIds.mockImplementation(
      ({ contract, providerIds }: { contract: string; providerIds: ReadonlySet<string> }) =>
        catalogPluginIds(providerIds, (entry) => entry.aurotrone?.contracts?.[contract]),
    );
    mocks.resolveOfficialExternalProviderPluginIds.mockImplementation(
      ({ providerIds }: { providerIds: ReadonlySet<string> }) =>
        catalogPluginIds(providerIds, (entry) =>
          entry.aurotrone?.providers?.flatMap(({ id, aliases = [] }) => [id, ...aliases]),
        ),
    );
    mocks.installPluginFromAuroHub.mockResolvedValue({
      ok: true,
      pluginId: "matrix",
      targetDir: "/tmp/aurotrone-plugins/matrix",
      version: "1.2.3",
      aurohub: {
        source: "aurohub",
        aurohubUrl: "https://aurohub.ai",
        aurohubPackage: "@aurotrone/plugin-matrix",
        aurohubFamily: "code-plugin",
        aurohubChannel: "official",
        version: "1.2.3",
        integrity: "sha256-aurohub",
        resolvedAt: "2026-05-01T00:00:00.000Z",
      },
    });
    mocks.installPluginFromNpmSpec.mockReset().mockResolvedValue(
      successfulInstall({
        pluginId: "matrix",
        npmSpec: "@aurotrone/plugin-matrix",
        version: "1.2.3",
        resolution: { integrity: "sha512-test" },
      }),
    );
  });

  afterEach(() => vi.restoreAllMocks());
}

export { mocks, prepareManagedPluginArtifactConsentHandler };
