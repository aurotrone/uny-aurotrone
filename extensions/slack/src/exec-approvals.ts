import { resolveApprovalApprovers } from "aurotrone/plugin-sdk/approval-auth-runtime";
import {
  createChannelExecApprovalProfileAsync,
  isChannelExecApprovalTargetRecipient,
} from "aurotrone/plugin-sdk/approval-client-runtime";
import { resolveCommandOwnerEntries } from "aurotrone/plugin-sdk/channel-config-helpers";
import type { AurotroneConfig } from "aurotrone/plugin-sdk/config-contracts";
import { normalizeStringifiedOptionalString } from "aurotrone/plugin-sdk/string-coerce-runtime";
import { resolveSlackAccount } from "./accounts.js";
import { formatSlackTarget, parseSlackTarget } from "./target-parsing.js";

function normalizeSlackUserLikeId(value: string): string | undefined {
  const upper = value.toUpperCase();
  return /^[UW][A-Z0-9]+$/.test(upper) ? upper : undefined;
}

export function normalizeSlackApproverTarget(value: string | number): string | undefined {
  const trimmed = normalizeStringifiedOptionalString(value);
  if (!trimmed) {
    return undefined;
  }
  try {
    const target = parseSlackTarget(trimmed.replace(/^slack:/i, ""), { defaultKind: "user" });
    const id = target?.kind === "user" ? normalizeSlackUserLikeId(target.id) : undefined;
    return target?.teamId && id
      ? formatSlackTarget({ kind: "user", id, teamId: target.teamId.toUpperCase() })
      : id;
  } catch {
    return undefined;
  }
}

export function normalizeSlackApproverId(value: string | number): string | undefined {
  const target = normalizeSlackApproverTarget(value);
  return target?.startsWith("team:") ? undefined : target;
}

export function getSlackExecApprovalApprovers(params: {
  cfg: AurotroneConfig;
  accountId?: string | null;
}): string[] {
  const resolved = resolveSlackAccount(params);
  const account = resolved.config;
  const ownerAllowFrom = resolveCommandOwnerEntries({
    ...params,
    channelId: "slack",
    accountId: resolved.accountId,
  });
  return resolveApprovalApprovers({
    explicit: account.execApprovals?.approvers ?? ownerAllowFrom,
    normalizeApprover: normalizeSlackApproverId,
  });
}

const slackExecApprovalProfile = createChannelExecApprovalProfileAsync({
  resolveConfig: (params) => resolveSlackAccount(params).config.execApprovals,
  resolveApprovers: getSlackExecApprovalApprovers,
  normalizeSenderId: normalizeSlackApproverId,
  isTargetRecipient: (params) =>
    isChannelExecApprovalTargetRecipient({
      ...params,
      channel: "slack",
      normalizeSenderId: normalizeSlackApproverId,
      matchTarget: ({ target, normalizedSenderId }) =>
        normalizeSlackApproverId(target.to) === normalizedSenderId,
    }),
});

export const isSlackExecApprovalClientEnabled = slackExecApprovalProfile.isClientEnabled;
export const isSlackExecApprovalAuthorizedSender = slackExecApprovalProfile.isAuthorizedSender;
export const resolveSlackExecApprovalTarget = slackExecApprovalProfile.resolveTarget;
export const shouldSuppressLocalSlackExecApprovalPrompt =
  slackExecApprovalProfile.shouldSuppressLocalPrompt;
