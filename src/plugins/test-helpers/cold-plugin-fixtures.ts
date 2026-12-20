import fs from "node:fs";
import path from "node:path";
import type { AurotroneConfig } from "../../config/types.aurotrone.js";

type ColdPluginFixtureOptions = {
  rootDir: string;
  pluginId?: string;
  packageName?: string;
  packageVersion?: string;
  packageJson?: Record<string, unknown>;
  providerId?: string;
  channelId?: string;
  authChoiceId?: string;
  runtimeMessage?: string;
  setupEntrySource?: string;
  manifest?: Record<string, unknown>;
};

export function createColdPluginFixture(options: ColdPluginFixtureOptions) {
  const { rootDir } = options;
  const pluginId = options.pluginId ?? "cold-control-plane";
  const providerId = options.providerId ?? "cold-model-provider";
  const channelId = options.channelId ?? "cold-channel";
  const authChoiceId = options.authChoiceId ?? "cold-provider-api-key";
  const runtimeSource = path.join(rootDir, "index.cjs");
  const runtimeMarker = path.join(rootDir, "runtime-loaded.txt");
  const writeJson = (name: string, value: object) =>
    fs.writeFileSync(path.join(rootDir, name), JSON.stringify(value, null, 2), "utf8");
  writeJson("package.json", {
    name: options.packageName ?? "@example/aurotrone-cold-control-plane",
    version: options.packageVersion ?? "1.0.0",
    ...options.packageJson,
    aurotrone: {
      extensions: ["./index.cjs"],
      ...(options.setupEntrySource !== undefined ? { setupEntry: "./setup-entry.cjs" } : {}),
    },
  });
  writeJson("aurotrone.plugin.json", {
    id: pluginId,
    name: "Cold Control Plane",
    configSchema: { type: "object" },
    providers: [providerId],
    channels: [channelId],
    channelConfigs: { [channelId]: { schema: { type: "object" } } },
    providerAuthChoices: [
      {
        provider: providerId,
        method: "api-key",
        choiceId: authChoiceId,
        choiceLabel: "Cold Provider API key",
        groupId: providerId,
        groupLabel: "Cold Provider",
        optionKey: "coldProviderApiKey",
        cliFlag: "--cold-provider-api-key",
        cliOption: "--cold-provider-api-key <key>",
        onboardingScopes: ["text-inference"],
      },
    ],
    ...options.manifest,
  });
  fs.writeFileSync(
    runtimeSource,
    `require("node:fs").writeFileSync(${JSON.stringify(runtimeMarker)}, "loaded", "utf8");\nthrow new Error(${JSON.stringify(options.runtimeMessage ?? "runtime entry should not load for cold plugin metadata discovery")});\n`,
    "utf8",
  );
  if (options.setupEntrySource !== undefined) {
    fs.writeFileSync(path.join(rootDir, "setup-entry.cjs"), options.setupEntrySource, "utf8");
  }
  return { authChoiceId, channelId, pluginId, providerId, rootDir, runtimeMarker, runtimeSource };
}

export function createColdPluginConfig(pluginDir: string, pluginId: string): AurotroneConfig {
  return {
    plugins: {
      load: { paths: [pluginDir] },
      entries: { [pluginId]: { enabled: true } },
    },
  };
}

export function createColdPluginHermeticEnv(
  homeDir: string,
  options: { bundledPluginsDir?: string } = {},
): NodeJS.ProcessEnv {
  return {
    ...process.env,
    AUROTRONE_HOME: path.join(homeDir, "home"),
    AUROTRONE_BUNDLED_PLUGINS_DIR: options.bundledPluginsDir,
    AUROTRONE_VERSION: "2026.4.25",
    VITEST: "true",
  };
}

export function isColdPluginRuntimeLoaded(fixture: { runtimeMarker: string }) {
  return fs.existsSync(fixture.runtimeMarker);
}
