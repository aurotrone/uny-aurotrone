import { uniqueStrings } from "@aurotrone/normalization-core/string-normalization";
import { GATEWAY_CLIENT_CAPS } from "../../packages/gateway-protocol/src/client-info.js";
import type { AurotroneConfig } from "../config/types.aurotrone.js";
import { resolveEffectiveToolPolicy } from "./agent-tools.policy.js";
import { wrapToolWorkspaceRootGuardWithOptions } from "./agent-tools.read.js";
import { isPrimaryBootstrapRun } from "./bootstrap-routing.js";
import type { resolveConversationQuestionInputMode } from "./conversation-capability-profile.js";
import {
  isToolExplicitlyAllowedByFactoryPolicy,
  mergeFactoryPolicyList,
} from "./aurotrone-tools.media-factory-plan.js";
import type { AurotroneToolsOptions } from "./aurotrone-tools.types.js";
import { resolveRequesterToolPolicies } from "./requester-tool-policy.js";
import { withPreparedSessionCapabilityRead } from "./subagents/spawn/subagent-session-store.js";
import type { ToolFsPolicy } from "./tool-fs-policy.js";
import {
  isRuntimeToolAllowed,
  isToolAllowedByPolicies,
  isToolAllowedByPolicyName,
} from "./tool-policy-match.js";
import {
  expandShippedCoreToolPolicyNames,
  mergeAlsoAllowPolicy,
  resolveToolProfilePolicy,
  type ToolPolicyLike,
} from "./tool-policy.js";
import type { AnyAgentTool } from "./tools/common.js";

function expandProgressCardPolicyNames(
  policy: ToolPolicyLike | undefined,
): ToolPolicyLike | undefined {
  return policy
    ? {
        allow: expandShippedCoreToolPolicyNames(policy.allow),
        deny: expandShippedCoreToolPolicyNames(policy.deny),
      }
    : undefined;
}

export function applyNodesToolWorkspaceGuard(
  nodesToolBase: AnyAgentTool,
  options: {
    fsPolicy?: ToolFsPolicy;
    sandboxContainerWorkdir?: string;
    sandboxRoot?: string;
    workspaceDir: string;
  },
): AnyAgentTool {
  if (options.fsPolicy?.workspaceOnly !== true) {
    return nodesToolBase;
  }
  return wrapToolWorkspaceRootGuardWithOptions(
    nodesToolBase,
    options.sandboxRoot ?? options.fsPolicy.root ?? options.workspaceDir,
    {
      containerWorkdir: options.sandboxContainerWorkdir,
      normalizeGuardedPathParams: true,
      pathParamKeys: ["outPath"],
    },
  );
}

type ProgressCardToolRegistrationParams = {
  agentId?: string;
  sandboxAgentId?: string;
  agentSessionKey?: string;
  config?: AurotroneConfig;
  modelId?: string;
  modelProvider?: string;
  pluginToolDenylist?: string[];
  runtimeToolAllowlist?: string[];
  fixedToolListing?: boolean;
};

export function prepareProgressCardToolForAurotroneTools(
  params: ProgressCardToolRegistrationParams,
) {
  return withPreparedSessionCapabilityRead(() =>
    shouldIncludeProgressCardToolForAurotroneTools(params),
  );
}

export function shouldIncludeProgressCardToolForAurotroneTools(
  params: ProgressCardToolRegistrationParams,
): boolean {
  if (params.config?.tools?.updatePlan === false) {
    return false;
  }
  if (
    !isToolAllowedByPolicyName("progress_card", {
      deny: expandShippedCoreToolPolicyNames(params.pluginToolDenylist),
    }) ||
    (!params.fixedToolListing &&
      !isRuntimeToolAllowed("progress_card", params.runtimeToolAllowlist))
  ) {
    return false;
  }
  const effective = resolveEffectiveToolPolicy({
    config: params.config,
    sessionKey: params.agentSessionKey,
    agentId: params.sandboxAgentId ?? params.agentId,
    modelProvider: params.modelProvider,
    modelId: params.modelId,
  });
  const profilePolicy = mergeAlsoAllowPolicy(
    resolveToolProfilePolicy(effective.profile),
    effective.profileAlsoAllow,
  );
  const providerProfilePolicy = mergeAlsoAllowPolicy(
    resolveToolProfilePolicy(effective.providerProfile),
    effective.providerProfileAlsoAllow,
  );
  return isToolAllowedByPolicies(
    "progress_card",
    [
      profilePolicy,
      providerProfilePolicy,
      effective.globalPolicy,
      effective.globalProviderPolicy,
      effective.agentPolicy,
      effective.agentProviderPolicy,
      resolveRequesterToolPolicies({
        config: params.config,
        agentId: params.agentId,
        sessionKey: params.agentSessionKey,
        senderPolicyMode: "never",
      }).subagentPolicy,
    ].map(expandProgressCardPolicyNames),
  );
}

export function resolveOptionalToolRegistrationPolicy(
  options: AurotroneToolsOptions | undefined,
  embedded: boolean,
): { includeMessageTool: boolean; scheduledWidgetExplicitlyAllowed: boolean } {
  const denylist = mergeFactoryPolicyList(
    options?.config?.tools?.deny,
    options?.pluginToolDenylist,
  );
  return {
    includeMessageTool:
      !embedded ||
      options?.sourceReplyDeliveryMode === "message_tool_only" ||
      isToolExplicitlyAllowedByFactoryPolicy({
        toolName: "message",
        allowlist: mergeFactoryPolicyList(
          options?.config?.tools?.allow,
          options?.config?.tools?.alsoAllow,
          options?.pluginToolAllowlist,
        ),
        denylist,
      }),
    scheduledWidgetExplicitlyAllowed: isToolExplicitlyAllowedByFactoryPolicy({
      toolName: "show_widget",
      allowlist: options?.runtimeToolAllowlist,
      denylist,
    }),
  };
}

type PrimarySessionToolRegistrationParams = {
  config?: AurotroneConfig;
  agentSessionKey?: string;
  pluginToolDenylist?: string[];
};

export function resolveAskUserTurnRefusal(params: {
  questionInputMode?: ReturnType<typeof resolveConversationQuestionInputMode>;
  clientCaps?: string[];
  listingClientCaps?: string[];
}): string | undefined {
  return (params.questionInputMode !== "native" && params.questionInputMode !== "buttons") ||
    (params.clientCaps ?? params.listingClientCaps)?.includes(GATEWAY_CLIENT_CAPS.NO_QUESTION_INPUT)
    ? "ask_user cannot ask on this turn: this channel or client has no question input. Ask the question in your reply instead."
    : undefined;
}

export function shouldIncludePrimarySessionToolForAurotroneTools(
  toolName: "ask_user" | "secrets",
  params: PrimarySessionToolRegistrationParams,
): boolean {
  const sessionKey = params.agentSessionKey?.trim();
  if (!sessionKey) {
    return false;
  }
  const deny = uniqueStrings([
    ...(params.config?.tools?.deny ?? []),
    ...(params.pluginToolDenylist ?? []),
  ]);
  return isPrimaryBootstrapRun(sessionKey) && isToolAllowedByPolicyName(toolName, { deny });
}
