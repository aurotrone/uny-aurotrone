import type { ChannelApprovalCapability } from "../channels/plugins/types.adapters.js";
import type { AurotroneConfig } from "../config/types.aurotrone.js";

export function canChannelEnforcePluginReviewerPolicy(
  cfg: AurotroneConfig,
  channel: string,
  capability:
    | Pick<ChannelApprovalCapability, "supportsScopedPluginApprovalApprovers">
    | null
    | undefined,
): boolean {
  return (
    !Object.hasOwn(cfg.approvals?.plugin ?? {}, channel) ||
    capability?.supportsScopedPluginApprovalApprovers === true
  );
}
