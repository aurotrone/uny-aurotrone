import { readConfigFileSnapshot } from "aurotrone/plugin-sdk/health";
import { setRuntimeConfigSnapshot } from "aurotrone/plugin-sdk/runtime-config-snapshot";

export async function readBrowserHostConfig() {
  const snapshot = await readConfigFileSnapshot({ observe: false, pluginValidation: "core-only" });
  if (!snapshot.valid) {
    throw new Error("Browser host configuration is invalid");
  }
  const cfg = snapshot.runtimeConfig ?? snapshot.config;
  setRuntimeConfigSnapshot(cfg, snapshot.sourceConfig);
  return cfg;
}
