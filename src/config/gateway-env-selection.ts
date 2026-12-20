import { collectConfigRuntimeEnvVars } from "./env-vars.js";
import type { AurotroneConfig } from "./types.js";

export const GATEWAY_CONFIG_SELECTION_ENV_KEYS: ReadonlySet<string> = new Set([
  "ANDROID_DATA",
  "HOME",
  "HOMEDRIVE",
  "HOMEPATH",
  "AUROTRONE_AGENT_DIR",
  "AUROTRONE_CONFIG_PATH",
  "AUROTRONE_HOME",
  "AUROTRONE_INCLUDE_ROOTS",
  "AUROTRONE_CONFIG_READONLY",
  "AUROTRONE_NIX_MODE",
  "AUROTRONE_OAUTH_DIR",
  "AUROTRONE_PACKAGE_DIR",
  "AUROTRONE_PROFILE",
  "AUROTRONE_STATE_DIR",
  "AUROTRONE_WORKSPACE_DIR",
  "PI_CODING_AGENT_DIR",
  "PREFIX",
  "USERPROFILE",
]);

export function assertGatewayConfigEnvSelectionUnchanged(
  previousConfig: AurotroneConfig,
  nextConfig: AurotroneConfig,
): void {
  const normalize = (config: AurotroneConfig) =>
    new Map(
      Object.entries(collectConfigRuntimeEnvVars(config)).map(([key, value]) => [
        key.toUpperCase(),
        value,
      ]),
    );
  const previous = normalize(previousConfig);
  const next = normalize(nextConfig);
  for (const key of GATEWAY_CONFIG_SELECTION_ENV_KEYS) {
    if (previous.get(key) !== next.get(key)) {
      throw new Error(
        `Config env cannot change process-stable Gateway selector ${key} during reload. Restart with the target environment instead.`,
      );
    }
  }
}
