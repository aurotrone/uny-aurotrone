import type { AurotroneConfig } from "../config/types.aurotrone.js";
import { isChannelStartupSuppressedByEnvironment } from "./server-sidecar-startup-mode.js";

export function resolveGatewayStartupSourceConfig(
  config: AurotroneConfig,
  env: NodeJS.ProcessEnv,
): AurotroneConfig {
  const skipChannels = isChannelStartupSuppressedByEnvironment(env);
  if (!skipChannels || !config.channels) {
    return config;
  }
  return {
    ...config,
    channels: undefined,
  };
}
