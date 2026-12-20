import type { AurotroneToolsOptions } from "./aurotrone-tools.types.js";
import { resolveEffectiveSessionReadOnly } from "./session-permission-exec-mode.js";
import { subagentAttachmentRootForRun } from "./subagents/subagent-attachment-paths.js";
import { resolveAurotroneToolsFsPolicy, type ToolFsPolicy } from "./tool-fs-policy.js";

export function resolveCapturedAurotroneToolsFsPolicy(
  options: Pick<
    AurotroneToolsOptions,
    | "fsPolicy"
    | "config"
    | "sessionPermissionPolicy"
    | "pluginExecutionAuthority"
    | "runSessionKey"
    | "agentSessionKey"
  >,
  sessionAgentId: string,
): ToolFsPolicy | undefined {
  const participationCeiling = options.pluginExecutionAuthority?.participationCeiling;
  const policy =
    options.fsPolicy ??
    resolveAurotroneToolsFsPolicy({
      cfg: options.config,
      agentId: sessionAgentId,
      sessionPermissionPolicy: options.sessionPermissionPolicy,
      participationCeiling,
      attachmentReadRoot: subagentAttachmentRootForRun(
        sessionAgentId,
        options.runSessionKey ?? options.agentSessionKey,
      ),
    });
  return policy &&
    resolveEffectiveSessionReadOnly({
      sessionPermissionPolicy: options.sessionPermissionPolicy,
      participationCeiling,
    })
    ? { ...policy, readOnly: true }
    : policy;
}
