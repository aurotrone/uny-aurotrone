import type { AurotroneConfig } from "../../config/types.aurotrone.js";

export function createPerSenderSessionConfig(
  overrides: Partial<NonNullable<AurotroneConfig["session"]>> = {},
): NonNullable<AurotroneConfig["session"]> {
  return {
    mainKey: "main",
    scope: "per-sender",
    ...overrides,
  };
}
