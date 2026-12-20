import fs from "node:fs";
import path from "node:path";
import { afterEach, assert, beforeEach, expect, it, vi } from "vitest";
import { useAutoCleanupTempDirTracker } from "../../../test/helpers/temp-dir.js";
import type { AurotroneConfig } from "../../config/types.aurotrone.js";
import { getGatewayPluginMetadataSnapshot } from "../../plugins/current-plugin-metadata-state.js";
import { clearPluginMetadataLifecycleCaches } from "../../plugins/plugin-metadata-lifecycle.js";
import { hasProfileDefaultOrigin } from "../../plugins/provider-manifest-defaults.js";
import { closeStateDatabaseForTest } from "../../test-utils/database-cleanup.js";
import { providerConfig } from "../model-catalog-fixtures.test-support.js";
import { prepareCandidateModelProfile } from "../model-profile-selection.js";
import { prepareThinkingProfileFixture } from "../model-profile-thinking.test-support.js";
import {
  buildThinkingCatalog,
  resolveThinkingSelectionCore,
} from "../model-thinking-default-core.js";
import { createBundledStaticCatalogModelResolver } from "./model.static-catalog.js";

const repoRoot = path.resolve(import.meta.dirname, "../../..");
const lookup = { provider: "deepseek", modelId: "deepseek-v4-flash" };
const tempDirs = useAutoCleanupTempDirTracker((cleanup) =>
  afterEach(async () => {
    await closeStateDatabaseForTest();
    vi.unstubAllEnvs();
    clearPluginMetadataLifecycleCaches();
    cleanup();
  }),
);

beforeEach(() => {
  clearPluginMetadataLifecycleCaches();
  const root = tempDirs.make("aurotrone-deepseek-profile-");
  const pluginRoot = path.join(root, "bundled", "deepseek");
  fs.mkdirSync(pluginRoot, { recursive: true });
  for (const file of ["aurotrone.plugin.json", "package.json"]) {
    fs.copyFileSync(path.join(repoRoot, "extensions/deepseek", file), path.join(pluginRoot, file));
  }
  for (const file of ["index.ts", "provider-discovery.ts"]) {
    fs.writeFileSync(
      path.join(pluginRoot, file),
      'throw new Error("cold lookup loaded runtime");\n',
    );
  }
  const env = {
    HOME: path.join(root, "home"),
    AUROTRONE_HOME: path.join(root, "home"),
    AUROTRONE_STATE_DIR: path.join(root, "state"),
    AUROTRONE_BUNDLED_PLUGINS_DIR: path.join(root, "bundled"),
    AUROTRONE_TEST_TRUST_BUNDLED_PLUGINS_DIR: "1",
    AUROTRONE_DISABLE_BUNDLED_PLUGINS: "0",
    AUROTRONE_DISABLE_BUNDLED_SOURCE_OVERLAYS: "1",
    VITEST: "true",
  };
  for (const [key, value] of Object.entries(env)) {
    vi.stubEnv(key, value);
  }
  assert(getGatewayPluginMetadataSnapshot() === undefined);
});

it("selects the authored DeepSeek profile through real cold bundled admission", () => {
  const row = createBundledStaticCatalogModelResolver({ includeRuntimeDiscovery: true })(lookup);
  expect(row?.compat?.defaultThinkingLevel).toBe("high");
  expect(hasProfileDefaultOrigin(row?.compat)).toBe(true);
  const preparedModelProfile = prepareCandidateModelProfile({
    ...lookup,
    wireModelId: lookup.modelId,
    runtime: "aurotrone",
  });
  expect(preparedModelProfile.modelProfile.resolved.profileId).toBe("aurotrone/deepseek-v4-flash");
  expect(
    resolveThinkingSelectionCore({
      cfg: {},
      provider: lookup.provider,
      model: lookup.modelId,
      agentRuntime: "aurotrone",
      preparedModelProfile,
    }),
  ).toMatchObject({ requestedLevel: "high", level: "high", requestedProfileDefault: true });
  const alternate = prepareThinkingProfileFixture({
    ...lookup,
    wireModelId: lookup.modelId,
    level: "low",
  });
  expect(alternate.modelProfile.resolved.common?.behavior?.chat?.defaults?.reasoning?.level).toBe(
    "low",
  );
  expect(
    resolveThinkingSelectionCore({
      cfg: {},
      provider: lookup.provider,
      model: lookup.modelId,
      agentRuntime: "aurotrone",
      preparedModelProfile: alternate,
    }),
  ).toMatchObject({ requestedLevel: "low", level: "low", requestedProfileDefault: true });
  expect(row?.compat?.defaultThinkingLevel).toBe("high");
  expect(hasProfileDefaultOrigin(row?.compat)).toBe(true);
  expect(getGatewayPluginMetadataSnapshot()).toBeUndefined();
});

it.each(["low", "high"] as const)("lets explicit %s own the cold catalog default", (level) => {
  const cfg: AurotroneConfig = providerConfig("deepseek", {
    api: "openai-completions",
    baseUrl: "https://api.deepseek.com",
    models: [
      {
        id: lookup.modelId,
        name: "Configured Flash",
        reasoning: true,
        input: ["text", "image"],
        contextWindow: 1_000_000,
        maxTokens: 384_000,
        cost: { input: 0.3, output: 1.2, cacheRead: 0.006, cacheWrite: 0 },
        compat: { defaultThinkingLevel: level },
      },
    ],
  });
  const catalog = buildThinkingCatalog({ cfg, provider: lookup.provider, model: lookup.modelId });
  expect(catalog[0]?.compat?.defaultThinkingLevel).toBe(level);
  expect(hasProfileDefaultOrigin(catalog[0]?.compat)).toBe(false);
  const selected = resolveThinkingSelectionCore({
    cfg,
    provider: lookup.provider,
    model: lookup.modelId,
    agentRuntime: "aurotrone",
    preparedModelProfile: prepareCandidateModelProfile({
      ...lookup,
      wireModelId: lookup.modelId,
      runtime: "aurotrone",
    }),
  });
  expect(selected).toMatchObject({ requestedLevel: level, level });
  expect(selected).not.toHaveProperty("requestedProfileDefault");
});
