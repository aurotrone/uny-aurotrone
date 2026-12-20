import type { AurotroneConfig } from "aurotrone/plugin-sdk/config-contracts";
import {
  readRuntimeConfig as getRuntimeConfig,
  getRuntimeConfigSourceSnapshot,
} from "aurotrone/plugin-sdk/runtime-config-snapshot";

export function loadBrowserConfigForRuntimeRefresh(): AurotroneConfig {
  return getRuntimeConfigSourceSnapshot() ?? getRuntimeConfig();
}
