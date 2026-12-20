import type { AurotroneConfig } from "../config/types.aurotrone.js";
import type { InstallPolicyFinding } from "../security/install-policy.js";
import type { SkillInstallSpec } from "../skills/types.js";

export type SkillInstallSpecMetadata = SkillInstallSpec;

export type InstallPolicyWarningDetails = {
  targetName: string;
  targetType: "skill" | "plugin";
  requestMode: "install" | "update";
  reason: string;
  findings?: InstallPolicyFinding[];
};

export type InstallPolicyWarningAcknowledgementRequest = InstallPolicyWarningDetails;

type InstallPolicyWarningAcknowledgementResult = { status: "approved" } | { status: "declined" };

export type InstallSafetyOverrides = {
  config?: AurotroneConfig;
  onInstallPolicyWarning?: (
    request: InstallPolicyWarningAcknowledgementRequest,
  ) => Promise<InstallPolicyWarningAcknowledgementResult>;
  trustedSourceLinkedOfficialInstall?: boolean;
};
