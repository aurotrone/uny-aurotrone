import { warnPluginSdkDeprecation } from "../plugins/sdk-deprecation.js";
import { assembleAurotroneCodingTools } from "./agent-tools.assembly.js";
import type { PluginCodingToolsOptions } from "./agent-tools.options.js";
import { prepareCodingToolAssembly } from "./agent-tools.preparation-sync.js";
import type { AnyAgentTool } from "./agent-tools.types.js";
import { resolveSessionToolListingClientCaps } from "./aurotrone-tools.client-caps.js";
import { withLegacySessionCapabilityRead } from "./subagents/spawn/subagent-session-store-legacy.js";

export {
  createAurotroneCodingToolsAsync,
  createAurotroneCodingToolsInternalAsync,
} from "./agent-tools.async.js";

/** @deprecated Use createAurotroneCodingToolsInternalAsync for runtime construction. */
export function createAurotroneCodingToolsInternal(
  ...args: Parameters<typeof assembleAurotroneCodingTools>
): AnyAgentTool[] {
  return withLegacySessionCapabilityRead(() => {
    const [options, ...rest] = args;
    const listingClientCaps =
      options?.listingClientCaps ?? resolveSessionToolListingClientCaps(options ?? {});
    return prepareCodingToolAssembly(
      assembleAurotroneCodingTools({ ...options, listingClientCaps }, ...rest),
    );
  });
}

/** @deprecated Use createAurotroneCodingToolsAsync to prepare policy through the worker. Supported through 2026-12-31. Removal in the first January 2027 stable release. */
export function createAurotroneCodingTools(options?: PluginCodingToolsOptions): AnyAgentTool[] {
  warnPluginSdkDeprecation({
    family: "tool-surface",
    method: "createAurotroneCodingTools",
    replacement: "await createAurotroneCodingToolsAsync()",
  });
  return createAurotroneCodingToolsInternal({
    ...options,
    unverifiedExecutionPolicy: true,
    readDelegationConfig: undefined,
    sessionEventSteerEligible: undefined,
    sessionEventSteerNarrowed: undefined,
  });
}
