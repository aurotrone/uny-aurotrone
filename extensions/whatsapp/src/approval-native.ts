import { createApproverRestrictedNativeApprovalCapabilityFromForwardingRoutesAsync } from "aurotrone/plugin-sdk/approval-delivery-runtime";
import { createLazyChannelApprovalNativeRuntimeAdapterAsync } from "aurotrone/plugin-sdk/approval-handler-adapter-runtime";
import type { ChannelApprovalKind } from "aurotrone/plugin-sdk/approval-handler-runtime";
import { buildApprovalReactionPromptPayloadForRequest } from "aurotrone/plugin-sdk/approval-reaction-runtime";
import { buildTypedApprovalPresentation } from "aurotrone/plugin-sdk/approval-reply-runtime";
import type {
  ExecApprovalRequest,
  PluginApprovalRequest,
} from "aurotrone/plugin-sdk/approval-runtime";
import type { ChannelApprovalCapability } from "aurotrone/plugin-sdk/channel-contract";
import type { AurotroneConfig } from "aurotrone/plugin-sdk/config-contracts";
import {
  listWhatsAppAccountIds,
  resolveDefaultWhatsAppAccountId,
  resolveWhatsAppAccount,
} from "./accounts.js";
import { getWhatsAppApprovalApprovers, whatsappApprovalAuth } from "./approval-auth.js";
import { isWhatsAppGroupJid, normalizeWhatsAppMessagingTarget } from "./normalize-target.js";

function isWhatsAppApprovalTransportEnabled(params: {
  cfg: AurotroneConfig;
  accountId?: string | null;
}): boolean {
  return resolveWhatsAppAccount({ cfg: params.cfg, accountId: params.accountId }).enabled;
}

const whatsappApproval = createApproverRestrictedNativeApprovalCapabilityFromForwardingRoutesAsync({
  channel: "whatsapp",
  channelLabel: "WhatsApp",
  authorizeActorAction: (params) => whatsappApprovalAuth.authorizeActorAction(params),
  authorizeActorActionAsync: (params) => whatsappApprovalAuth.authorizeActorActionAsync(params),
  routing: {
    defaultForwardingMode: "session",
    isTransportEnabled: isWhatsAppApprovalTransportEnabled,
    listAccountIds: listWhatsAppAccountIds,
    resolveDefaultAccountId: resolveDefaultWhatsAppAccountId,
    normalizeTo: normalizeWhatsAppMessagingTarget,
    resolveApprovers: getWhatsAppApprovalApprovers,
    isOriginTargetAllowed: ({ cfg, accountId, target }) =>
      !isWhatsAppGroupJid(target.to) || getWhatsAppApprovalApprovers({ cfg, accountId }).length > 0,
  },
  describeExecApprovalSetup: ({ accountId }) => {
    const prefix =
      accountId && accountId !== "default"
        ? `channels.whatsapp.accounts.${accountId}`
        : "channels.whatsapp";
    return `WhatsApp supports native exec approvals for this account when \`approvals.exec.enabled\` is true and the route allows WhatsApp. Link WhatsApp and keep the gateway running; configure \`${prefix}.allowFrom\` to restrict approvers.`;
  },
  render: {
    exec: {
      buildPendingPayload: ({ request, nowMs }) =>
        buildWhatsAppPendingPayload({ request, nowMs }, "exec"),
    },
    plugin: {
      buildPendingPayload: ({ request, nowMs }) =>
        buildWhatsAppPendingPayload({ request, nowMs }, "plugin"),
    },
  },
  createNativeRuntime: (routing) =>
    createLazyChannelApprovalNativeRuntimeAdapterAsync({
      capabilityBoundary: true,
      eventKinds: ["exec", "plugin", "system-agent"],
      isConfigured: ({ cfg, accountId, context }) =>
        Boolean(context) &&
        routing.canAnyApprovalPotentiallyRouteToChannel({
          cfg,
          accountId,
          nativeSessionOnly: true,
        }),
      shouldHandle: async ({ cfg, accountId, context, approvalKind, request }) =>
        Boolean(context) &&
        routing.shouldHandleApprovalRequest({ cfg, accountId, approvalKind, request }),
      load: async () =>
        (await import("./approval-handler.runtime.js")).whatsappApprovalNativeRuntime,
    }),
});

function buildWhatsAppPendingPayload(
  params: { request: ExecApprovalRequest | PluginApprovalRequest; nowMs: number },
  approvalKind: ChannelApprovalKind,
) {
  const payload = buildApprovalReactionPromptPayloadForRequest(params);
  return {
    ...payload,
    presentation: buildTypedApprovalPresentation({
      approvalId: params.request.id,
      approvalKind,
      allowedDecisions: payload.allowedDecisions,
    }),
  };
}

export const whatsappApprovalCapability: ChannelApprovalCapability = whatsappApproval.capability;
