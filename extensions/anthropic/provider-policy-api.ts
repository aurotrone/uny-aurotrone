import {
  resolveClaudeHaiku55ModelIdentity,
  resolveClaudeModelIdentity,
  resolveClaudeMythos5ModelIdentity,
  resolveClaudeOpus55ModelIdentity,
  resolveClaudeSonnet55ModelIdentity,
  resolveClaudeThinkingProfile,
} from "aurotrone/plugin-sdk/claude-model-runtime";
import type { ProviderDefaultThinkingPolicyContext } from "aurotrone/plugin-sdk/plugin-entry";
import type {
  ModelProviderConfig,
  ProviderResponseModelEquivalenceContext,
} from "aurotrone/plugin-sdk/provider-model-types";
import { CLAUDE_CLI_OFF_THINKING_PROFILE, CLAUDE_CLI_PROFILE_ID } from "./cli-constants.js";
import { normalizeAnthropicProviderConfigForProvider } from "./config-defaults.js";
import { resolveClaudeReleaseProfileName } from "./model-profile-policy.js";
export { applyAnthropicConfigDefaults as applyConfigDefaults } from "./config-defaults.js";
export { resolveAnthropicProactiveCadenceMs as resolveProactiveCadenceMs } from "./config-defaults.js";

export const normalizeConfig = normalizeAnthropicProviderConfigForProvider<ModelProviderConfig>;

export { resolveFastModeSupport } from "./fast-mode-policy.js";
export { resolveModelProfileClasses } from "./model-profile-policy.js";

export function isResponseModelEquivalent({
  requestedModelId,
  responseModelId,
}: ProviderResponseModelEquivalenceContext): boolean {
  return responseModelId.replace(/-\d{8}$/u, "") === requestedModelId;
}

export const deprecatedProfileIds = [CLAUDE_CLI_PROFILE_ID] as const;

function matchesReleaseProfile(
  ref: Parameters<typeof resolveClaudeReleaseProfileName>[0],
  profileId: string | undefined,
) {
  const name = resolveClaudeReleaseProfileName(ref);
  return name !== undefined && profileId === `aurotrone/${name}`;
}

export function resolveThinkingProfile(params: ProviderDefaultThinkingPolicyContext) {
  const modelRef = { id: params.modelId, params: params.params };
  const contractModelId = resolveClaudeModelIdentity(modelRef);
  const provider = params.provider.trim().toLowerCase();
  switch (provider) {
    case "anthropic":
    case "claude-cli": {
      if (provider === "claude-cli" && resolveClaudeMythos5ModelIdentity({ id: contractModelId })) {
        return CLAUDE_CLI_OFF_THINKING_PROFILE;
      }
      const profile = resolveClaudeThinkingProfile(contractModelId, params.params, {
        includeNativeMax: true,
      });
      const defaultLevel = params.modelProfileDefaultThinkingLevel;
      return provider === "anthropic" &&
        params.agentRuntime === "aurotrone" &&
        defaultLevel !== undefined &&
        (resolveClaudeOpus55ModelIdentity(modelRef) !== undefined ||
          resolveClaudeSonnet55ModelIdentity(modelRef) !== undefined ||
          resolveClaudeHaiku55ModelIdentity(modelRef) !== undefined ||
          matchesReleaseProfile(modelRef, params.modelProfileId))
        ? { ...profile, requestedDefaultLevel: defaultLevel }
        : profile;
    }
    default:
      return null;
  }
}
