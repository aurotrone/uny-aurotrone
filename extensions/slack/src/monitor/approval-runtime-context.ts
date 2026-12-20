import type { App } from "@slack/bolt";
import type { WebClient } from "@slack/web-api";
import { CHANNEL_APPROVAL_NATIVE_RUNTIME_CONTEXT_CAPABILITY } from "aurotrone/plugin-sdk/approval-handler-adapter-runtime";
import type { ChannelRuntimeSurface } from "aurotrone/plugin-sdk/channel-contract";
import { registerChannelRuntimeContext } from "aurotrone/plugin-sdk/channel-runtime-context";
import type { SlackAccountConfig } from "aurotrone/plugin-sdk/config-contracts";
import type { SlackInstallationIdentity } from "./enterprise-install.js";

export function registerSlackApprovalRuntimeContext(params: {
  app: App;
  config: NonNullable<SlackAccountConfig["execApprovals"]>;
  resolveClient: (teamId?: string) => WebClient;
  identity: Extract<SlackInstallationIdentity, { kind: "workspace" | "enterprise" }>;
  channelRuntime?: ChannelRuntimeSurface;
  accountId: string;
  abortSignal?: AbortSignal;
}): void {
  const approvalContext = {
    app: params.app,
    config: params.config,
    resolveClient: params.resolveClient,
    ...(params.identity.kind === "workspace" ? { workspaceTeamId: params.identity.teamId } : {}),
    ...(params.identity.kind === "enterprise"
      ? { enterprise: { enterpriseId: params.identity.enterpriseId } }
      : {}),
  };
  registerChannelRuntimeContext({
    channelRuntime: params.channelRuntime,
    channelId: "slack",
    accountId: params.accountId,
    capability: CHANNEL_APPROVAL_NATIVE_RUNTIME_CONTEXT_CAPABILITY,
    context: approvalContext,
    abortSignal: params.abortSignal,
  });
}
