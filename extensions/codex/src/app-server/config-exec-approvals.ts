import {
  execPolicy,
  type EmbeddedRunAttemptParamsV2,
} from "aurotrone/plugin-sdk/agent-harness-runtime";
import { resolveAgentConfig } from "aurotrone/plugin-sdk/agent-scope-runtime";
import type { AurotroneConfig } from "aurotrone/plugin-sdk/config-contracts";
import {
  resolveExecApprovalsFromFile,
  type ExecApprovalsFile,
} from "aurotrone/plugin-sdk/exec-approvals-runtime";
import type {
  AurotroneExecApprovalFloorsForCodexAppServer,
  AurotroneExecMode,
  AurotroneExecPolicyForCodexAppServer,
} from "./config-contracts.js";
import { readExecAsk, readExecSecurity, readRecord } from "./config-utils.js";

export function resolveAurotroneExecPolicyForCodexAppServer(params: {
  permissionMode?: EmbeddedRunAttemptParamsV2["permissionMode"];
  execOverrides?: {
    mode?: unknown;
    security?: unknown;
    ask?: unknown;
  };
  approvals?: ExecApprovalsFile;
  config?: AurotroneConfig;
  agentId?: string;
}): AurotroneExecPolicyForCodexAppServer {
  if (params.permissionMode === "full") {
    return resolveAurotroneExecPolicy({ mode: "full" });
  }
  const globalExec = readRecord(params.config?.tools?.exec);
  const globalPolicy = applyAurotroneExecPolicyLayer(
    resolveAurotroneExecPolicy({ mode: "full" }, false),
    globalExec,
  );
  const agentId = params.agentId?.trim();
  const agentExec = agentId
    ? readRecord(resolveAgentConfig(params.config ?? {}, agentId)?.tools?.exec)
    : undefined;
  const basePolicy = applyAurotroneExecPolicyLayer(globalPolicy, agentExec);
  const overridePolicy = applyAurotroneExecPolicyLayer(basePolicy, params.execOverrides);
  const approvalFloors = params.approvals
    ? resolveExecApprovalsFromFile({
        file: params.approvals,
        agentId: params.agentId,
        overrides: { security: overridePolicy.security, ask: overridePolicy.ask },
      }).agent
    : undefined;
  if (!approvalFloors) {
    return overridePolicy;
  }
  const nextSecurity = approvalFloors.security
    ? execPolicy.minSecurity(overridePolicy.security, approvalFloors.security)
    : overridePolicy.security;
  const nextAsk = approvalFloors.ask
    ? execPolicy.maxAsk(overridePolicy.ask, approvalFloors.ask)
    : overridePolicy.ask;
  if (nextSecurity === overridePolicy.security && nextAsk === overridePolicy.ask) {
    return overridePolicy;
  }
  return resolveAurotroneExecPolicy({ security: nextSecurity, ask: nextAsk });
}

function applyAurotroneExecPolicyLayer(
  base: AurotroneExecPolicyForCodexAppServer,
  exec?: { mode?: unknown; security?: unknown; ask?: unknown },
): AurotroneExecPolicyForCodexAppServer {
  if (!exec) {
    return base;
  }
  const mode = readExecMode(exec.mode);
  if (mode !== undefined) {
    return resolveAurotroneExecPolicy({ mode });
  }
  const security = readExecSecurity(exec.security);
  const ask = readExecAsk(exec.ask);
  if (security === undefined && ask === undefined) {
    return base;
  }
  return resolveAurotroneExecPolicy({ security: security ?? base.security, ask: ask ?? base.ask });
}

function resolveAurotroneExecPolicy(
  policy: AurotroneExecApprovalFloorsForCodexAppServer & { mode?: AurotroneExecMode },
  touched = true,
): AurotroneExecPolicyForCodexAppServer {
  const { mode, security, ask } = execPolicy.resolveExecModePolicy({
    mode: policy.mode,
    security: policy.security ?? "full",
    ask: policy.ask ?? "off",
  });
  return { mode, security, ask, touched };
}

function readExecMode(value: unknown): AurotroneExecMode | undefined {
  return value === "deny" ||
    value === "allowlist" ||
    value === "ask" ||
    value === "auto" ||
    value === "full"
    ? value
    : undefined;
}
