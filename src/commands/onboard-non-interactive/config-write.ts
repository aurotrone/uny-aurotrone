import type { AurotroneConfig } from "../../config/types.aurotrone.js";

export async function commitNonInteractiveOnboardConfig(params: {
  nextConfig: AurotroneConfig;
  baseConfig: AurotroneConfig;
  baseHash?: string;
  reset?: boolean;
}): Promise<AurotroneConfig> {
  const { writeWizardConfigFile } = await import("../../wizard/setup.shared.js");
  return (
    await writeWizardConfigFile(params.nextConfig, {
      mergeBase: params.baseConfig,
      allowConfigSizeDrop: params.reset === true,
      ...(params.baseHash !== undefined ? { baseHash: params.baseHash } : {}),
    })
  ).nextConfig;
}
