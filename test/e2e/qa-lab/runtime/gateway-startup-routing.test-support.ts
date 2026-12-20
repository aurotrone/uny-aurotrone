import fs from "node:fs/promises";
import path from "node:path";
import { clearRuntimeConfigSnapshot } from "../../../../src/config/config.js";
import { resetConfigOverrides } from "../../../../src/config/runtime-overrides.js";
import { clearSessionStoreCacheForTest } from "../../../../src/config/sessions/store-writer-state.js";
import { resetAgentEventsForTest } from "../../../../src/infra/agent-events.js";
import { resetSystemEventsForTest } from "../../../../src/infra/system-events.js";
import { captureEnv, deleteTestEnvValue, setTestEnvValue } from "../../../../src/test-utils/env.js";

export function resetGatewayState(): void {
  resetConfigOverrides();
  clearRuntimeConfigSnapshot();
  clearSessionStoreCacheForTest();
  resetAgentEventsForTest({ preserveListeners: true });
  resetSystemEventsForTest();
}

export async function prepareRecoveryHome(home: string, token: string, channels = false) {
  const stateDir = path.join(home, ".aurotrone");
  const workspaceDir = path.join(home, "workspace");
  const bundledPluginsDir = path.join(home, "empty-bundled-plugins");
  const directories = [stateDir, bundledPluginsDir, ...(channels ? [workspaceDir] : [])];
  await Promise.all(directories.map((dir) => fs.mkdir(dir, { recursive: true })));
  const env = {
    HOME: home,
    AUROTRONE_STATE_DIR: stateDir,
    AUROTRONE_GATEWAY_TOKEN: token,
    AUROTRONE_SKIP_CHANNELS: channels ? undefined : "1",
    AUROTRONE_CONFIG_PATH: undefined,
    AUROTRONE_SKIP_GMAIL_WATCHER: "1",
    AUROTRONE_SKIP_CRON: "0",
    AUROTRONE_SKIP_CANVAS_HOST: "1",
    AUROTRONE_SKIP_BROWSER_CONTROL_SERVER: "1",
    AUROTRONE_SKIP_PROVIDERS: "1",
    AUROTRONE_BUNDLED_PLUGINS_DIR: bundledPluginsDir,
    AUROTRONE_DISABLE_BUNDLED_PLUGINS: "1",
    ...(channels ? { AUROTRONE_TEST_MINIMAL_GATEWAY: undefined } : {}),
  };
  const envSnapshot = captureEnv([
    ...Object.keys(env),
    ...(channels
      ? ["AUROTRONE_TEST_GATEWAY_OVERRIDE_TOKEN", "AUROTRONE_TEST_RUNTIME_OVERRIDE_TOKEN"]
      : []),
  ]);
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined) {
      deleteTestEnvValue(key);
    } else {
      setTestEnvValue(key, value);
    }
  }
  return { stateDir, workspaceDir, configPath: path.join(stateDir, "aurotrone.json"), envSnapshot };
}
