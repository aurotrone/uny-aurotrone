import type { AurotroneConfig } from "../../config/types.aurotrone.js";

export function createCliRuntimeExecutionProviderMock() {
  return ({
    provider,
    cfg,
    modelId,
  }: {
    provider?: string;
    cfg?: AurotroneConfig;
    modelId?: string;
  }) => {
    const key = provider && modelId ? `${provider}/${modelId}` : undefined;
    const runtime = key
      ? cfg?.agents?.defaults?.models?.[key]?.agentRuntime?.id?.trim()
      : undefined;
    return runtime || provider;
  };
}
