import fs from "node:fs/promises";
import path from "node:path";
import { vi, type Mock } from "vitest";
import type { runPostCorePluginConvergence } from "../../commands/doctor/shared/post-core-plugin-convergence.js";
import { createTestConfigSnapshot } from "../../commands/test-runtime-config-helpers.js";
import type { readConfigFileSnapshot as ReadConfigFileSnapshot } from "../../config/config.js";
import type {
  AurotroneConfig,
  ConfigFileSnapshot,
  ConfigValidationIssue,
} from "../../config/types.aurotrone.js";
import { writeJsonFixture } from "./update-cli-package.test-support.js";
import type { completePostCorePluginUpdate } from "./update-command-fresh-doctor.js";
import { createPostCorePluginUpdateResult } from "./update-command-plugins-internals.js";

type PostCoreUpdateOptions = Parameters<typeof completePostCorePluginUpdate>[0];

export function createChangedPostCoreUpdateOptions(
  overrides: Partial<PostCoreUpdateOptions> = {},
): PostCoreUpdateOptions {
  return {
    root: "/tmp/aurotrone-updated-root",
    pluginUpdate: createPostCorePluginUpdateResult({
      status: "ok",
      changed: true,
      warnings: [],
      npm: { changed: true, outcomes: [] },
    }),
    yes: true,
    json: true,
    timeoutMs: 30_000,
    ...overrides,
  };
}

export function createConfigValidationFailure(
  issues: readonly ConfigValidationIssue[],
  message = "config invalid",
) {
  return Object.assign(new Error(message), {
    failed: true,
    exitCode: 1,
    stdout: JSON.stringify({ valid: false, issues }),
  });
}

export function createUpdateCliBaseSnapshot(config: AurotroneConfig): ConfigFileSnapshot {
  return createTestConfigSnapshot(config, config, "/tmp/aurotrone-config.json");
}

export const pluginSyncResult = (
  config: AurotroneConfig,
  changed = false,
  overrides: {
    warnings?: string[];
    errors?: Array<{ pluginId: string; message: string; code?: string }>;
  } = {},
) => ({
  changed,
  config,
  summary: {
    switchedToBundled: [],
    switchedToAuroHub: [],
    switchedToNpm: [],
    warnings: [],
    errors: [],
    ...overrides,
  },
});

export const npmPluginUpdateResult = (config: AurotroneConfig) => ({
  changed: false,
  config,
  outcomes: [],
});

export const postCoreConvergenceResult = (
  overrides: Partial<{
    changes: string[];
    warnings: Array<{ pluginId?: string; reason: string; message: string; guidance: string[] }>;
    errored: boolean;
  }> = {},
) => ({
  configChanges: [],
  installedPluginIdRecovery: new Map(),
  changes: [],
  warnings: [],
  errored: false,
  smokeFailures: [],
  installRecords: {},
  ...overrides,
});

export function mockPostCoreConvergenceOnce(
  spy: Pick<Mock<typeof runPostCorePluginConvergence>, "mockImplementationOnce">,
  overrides: Partial<Awaited<ReturnType<typeof runPostCorePluginConvergence>>> = {},
): void {
  spy.mockImplementationOnce(async ({ cfg }) => ({
    ...postCoreConvergenceResult(),
    config: cfg,
    ...overrides,
  }));
}

export const stableConfig = (overrides: Omit<AurotroneConfig, "update"> = {}): AurotroneConfig => ({
  update: { channel: "stable" },
  ...overrides,
});

export const stableWhatsAppConfig = (): AurotroneConfig =>
  stableConfig({
    channels: {
      whatsapp: { enabled: true, dmPolicy: "pairing" },
    },
  });

export function createUpdateCliConfigFixtures(deps: {
  baseConfig: AurotroneConfig;
  baseSnapshot: ConfigFileSnapshot;
  readConfigFileSnapshot: typeof ReadConfigFileSnapshot;
  syncPluginsForUpdateChannel: Mock;
  updateNpmInstalledPlugins: Mock;
  createCaseDir: (prefix: string) => string;
}) {
  const fixtures = {
    mockNpmPluginOutcomes: (outcomes: unknown[], changed = false, config = deps.baseConfig) => {
      deps.updateNpmInstalledPlugins.mockResolvedValueOnce({ changed, config, outcomes });
    },
    mockNoopPostUpdatePluginConvergence: () => {
      deps.syncPluginsForUpdateChannel.mockImplementation(async ({ config }) =>
        pluginSyncResult(config),
      );
      deps.updateNpmInstalledPlugins.mockImplementation(async ({ config }) =>
        npmPluginUpdateResult(config),
      );
    },
    configSnapshot: (
      config: AurotroneConfig,
      overrides: Partial<ConfigFileSnapshot> = {},
    ): ConfigFileSnapshot => {
      return {
        ...deps.baseSnapshot,
        parsed: config,
        resolved: config,
        sourceConfig: config,
        config,
        runtimeConfig: config,
        ...overrides,
      };
    },
    mockPostDoctorSnapshot: (
      configPath: string,
      config: AurotroneConfig,
      options: { preserveParsed?: boolean } = {},
    ) => {
      vi.mocked(deps.readConfigFileSnapshot).mockResolvedValue(
        fixtures.configSnapshot(config, {
          path: configPath,
          parsed: options.preserveParsed ? deps.baseSnapshot.parsed : config,
          resolved: deps.baseSnapshot.resolved,
          hash: "post-doctor-hash",
        }),
      );
    },
    setupPostCoreConfigFixture: async (params: {
      backupConfig?: AurotroneConfig;
      postDoctorConfig: AurotroneConfig;
      preUpdateConfig?: AurotroneConfig;
      snapshotSuffix?: ".bak" | ".pre-update";
      preserveParsed?: boolean;
    }) => {
      const tempDir = deps.createCaseDir("aurotrone-update");
      const configPath = path.join(tempDir, "aurotrone.json");
      await fs.mkdir(tempDir, { recursive: true });
      if (params.preUpdateConfig) {
        await writeJsonFixture(
          configPath + (params.snapshotSuffix ?? ".pre-update"),
          params.preUpdateConfig,
        );
      }
      if (params.backupConfig) {
        await writeJsonFixture(configPath + ".bak", params.backupConfig);
      }
      await writeJsonFixture(configPath, params.postDoctorConfig);
      fixtures.mockPostDoctorSnapshot(configPath, params.postDoctorConfig, {
        preserveParsed: params.preserveParsed,
      });
      fixtures.mockNoopPostUpdatePluginConvergence();
      return { tempDir, configPath };
    },
  };
  return fixtures;
}
