import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { captureEnv, deleteTestEnvValue, setTestEnvValue } from "../test-utils/env.js";
import { GATEWAY_STARTUP_MUTATED_ENV_KEYS } from "./test-helpers.env.js";

export const GATEWAY_TEST_ENV_KEYS = [
  "HOME",
  ...GATEWAY_STARTUP_MUTATED_ENV_KEYS,
  "AUROTRONE_STATE_DIR",
  "AUROTRONE_CONFIG_PATH",
  "AUROTRONE_GATEWAY_TOKEN",
  "AUROTRONE_TEST_GATEWAY_OVERRIDE_TOKEN",
  "AUROTRONE_TEST_RUNTIME_OVERRIDE_TOKEN",
  "AUROTRONE_TEST_MINIMAL_GATEWAY",
  "AUROTRONE_SKIP_CHANNELS",
  "AUROTRONE_SKIP_GMAIL_WATCHER",
  "AUROTRONE_SKIP_CRON",
  "AUROTRONE_SKIP_CANVAS_HOST",
  "AUROTRONE_SKIP_BROWSER_CONTROL_SERVER",
  "AUROTRONE_SKIP_PROVIDERS",
  "AUROTRONE_BUNDLED_PLUGINS_DIR",
  "AUROTRONE_DISABLE_BUNDLED_PLUGINS",
] as const;

async function createEmptyBundledPluginsDir(tempHome: string): Promise<string> {
  const bundledPluginsDir = path.join(tempHome, "aurotrone-test-empty-bundled-plugins");
  await fs.mkdir(bundledPluginsDir, { recursive: true });
  return bundledPluginsDir;
}

export async function createGatewayConfigPath(tempHome: string): Promise<string> {
  const configPath = path.join(tempHome, ".aurotrone", "aurotrone.json");
  await fs.mkdir(path.dirname(configPath), { recursive: true });
  return configPath;
}

export async function removeGatewayTempHome(tempHome: string): Promise<void> {
  await fs.rm(tempHome, {
    recursive: true,
    force: true,
    maxRetries: 10,
    retryDelay: 50,
  });
}

export async function setupGatewayTempHome(params: { prefix: string; minimalGateway?: boolean }) {
  const envSnapshot = captureEnv([...GATEWAY_TEST_ENV_KEYS]);

  const tempHome = await fs.mkdtemp(path.join(os.tmpdir(), params.prefix));
  await fs.mkdir(path.join(tempHome, ".aurotrone"), { mode: 0o700 });
  setTestEnvValue("HOME", tempHome);
  setTestEnvValue("AUROTRONE_STATE_DIR", path.join(tempHome, ".aurotrone"));
  deleteTestEnvValue("AUROTRONE_CONFIG_PATH");
  setTestEnvValue("AUROTRONE_SKIP_CHANNELS", "1");
  setTestEnvValue("AUROTRONE_SKIP_GMAIL_WATCHER", "1");
  setTestEnvValue("AUROTRONE_SKIP_CRON", "1");
  setTestEnvValue("AUROTRONE_SKIP_CANVAS_HOST", "1");
  setTestEnvValue("AUROTRONE_SKIP_BROWSER_CONTROL_SERVER", "1");
  setTestEnvValue("AUROTRONE_SKIP_PROVIDERS", "1");
  if (params.minimalGateway) {
    setTestEnvValue("AUROTRONE_TEST_MINIMAL_GATEWAY", "1");
  } else {
    deleteTestEnvValue("AUROTRONE_TEST_MINIMAL_GATEWAY");
  }

  const workspaceDir = path.join(tempHome, "aurotrone");
  await fs.mkdir(workspaceDir, { recursive: true });
  setTestEnvValue("AUROTRONE_BUNDLED_PLUGINS_DIR", await createEmptyBundledPluginsDir(tempHome));
  setTestEnvValue("AUROTRONE_DISABLE_BUNDLED_PLUGINS", "1");
  return { envSnapshot, tempHome, workspaceDir };
}
