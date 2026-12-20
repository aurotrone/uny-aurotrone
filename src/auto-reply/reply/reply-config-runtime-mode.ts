import type { AurotroneConfig } from "../../config/types.aurotrone.js";

const replyConfigRuntimeModes = new WeakMap<AurotroneConfig, "fast" | "full">();

export function markReplyConfigRuntimeMode<T extends AurotroneConfig>(
  config: T,
  runtimeMode: "fast" | "full",
): T {
  replyConfigRuntimeModes.set(config, runtimeMode);
  return config;
}

export function isCompleteReplyConfig(config: unknown): config is AurotroneConfig {
  return Boolean(
    config && typeof config === "object" && replyConfigRuntimeModes.has(config as AurotroneConfig),
  );
}

export function usesFullReplyRuntime(config: unknown): boolean {
  if (!config || typeof config !== "object") {
    return false;
  }
  const mode = replyConfigRuntimeModes.get(config as AurotroneConfig);
  return mode === "full";
}
