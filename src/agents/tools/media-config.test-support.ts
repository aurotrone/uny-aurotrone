import { setRuntimeConfigSnapshot } from "../../config/runtime-snapshot.js";
import type { AurotroneConfig } from "../../config/types.aurotrone.js";

export function configWithDefaults(
  defaults: NonNullable<NonNullable<AurotroneConfig["agents"]>["defaults"]>,
): AurotroneConfig {
  const config = { agents: { defaults } };
  setRuntimeConfigSnapshot(config, config);
  return config;
}
