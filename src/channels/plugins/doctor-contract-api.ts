import type { LegacyConfigRule } from "../../config/legacy.shared.js";
import type { AurotroneConfig } from "../../config/types.js";
import { loadBundledPluginPublicArtifactModuleFromCandidatesSync } from "../../plugins/public-surface-loader.js";

type BundledChannelDoctorCompatibilityMutation = {
  config: AurotroneConfig;
  changes: string[];
};

type BundledChannelDoctorContractApi = {
  legacyConfigRules?: readonly LegacyConfigRule[];
  normalizeCompatibilityConfig?: (params: {
    cfg: AurotroneConfig;
  }) => BundledChannelDoctorCompatibilityMutation;
};

export function loadBundledChannelDoctorContractApi(
  channelId: string,
): BundledChannelDoctorContractApi | undefined {
  return (
    loadBundledPluginPublicArtifactModuleFromCandidatesSync<BundledChannelDoctorContractApi>({
      dirName: channelId.trim(),
      artifactCandidates: ["doctor-contract-api.js"],
    }) ?? undefined
  );
}
