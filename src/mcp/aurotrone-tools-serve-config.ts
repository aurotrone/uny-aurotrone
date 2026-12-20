import { normalizeCsvOrLooseStringList } from "@aurotrone/normalization-core/string-normalization";
import type { SystemAgentToolOptions } from "../agents/tools/system-agent-tool.js";
import { resolveAurotronePackageRootSync } from "../infra/aurotrone-root.js";
import { resolvePackageRuntimeProcessEntrypointUrl } from "../infra/runtime-process-package-url.js";
import { resolveRuntimeWorkerArgv } from "../infra/runtime-worker-url.js";
import type { BundleMcpConfig } from "../plugins/bundle-mcp.types.js";

export const AUROTRONE_TOOLS_MCP_TOOLS_ENV = "AUROTRONE_TOOLS_MCP_TOOLS";
export const AUROTRONE_TOOLS_MCP_SYSTEM_AGENT_SURFACE_ENV =
  "AUROTRONE_TOOLS_MCP_SYSTEM_AGENT_SURFACE";
export const AUROTRONE_TOOLS_MCP_SYSTEM_AGENT_APPROVAL_ARMED_ENV =
  "AUROTRONE_TOOLS_MCP_SYSTEM_AGENT_APPROVAL_ARMED";
export const AUROTRONE_TOOLS_MCP_SYSTEM_AGENT_PROPOSAL_ENV =
  "AUROTRONE_TOOLS_MCP_SYSTEM_AGENT_PROPOSAL";
const APPROVAL_ARMED_OPERATOR_ONLY_VALUE = "operator-only";

const AUROTRONE_TOOLS_MCP_TOOL_IDS = ["cron", "aurotrone"] as const;
export type AurotroneToolsMcpToolId = (typeof AUROTRONE_TOOLS_MCP_TOOL_IDS)[number];

function isAurotroneToolsMcpToolId(value: string): value is AurotroneToolsMcpToolId {
  return (AUROTRONE_TOOLS_MCP_TOOL_IDS as readonly string[]).includes(value);
}

export function resolveAurotroneToolsMcpToolSelection(
  env: NodeJS.ProcessEnv = process.env,
): AurotroneToolsMcpToolId[] {
  const raw = env[AUROTRONE_TOOLS_MCP_TOOLS_ENV]?.trim();
  if (!raw) {
    return ["cron"];
  }
  const entries = normalizeCsvOrLooseStringList(raw);
  const selection = entries.filter(isAurotroneToolsMcpToolId);
  if (selection.length === 0 || selection.length !== entries.length) {
    throw new Error(
      `${AUROTRONE_TOOLS_MCP_TOOLS_ENV} must be a comma list of: ${AUROTRONE_TOOLS_MCP_TOOL_IDS.join(", ")}`,
    );
  }
  return selection;
}

export function resolveAurotroneToolsMcpSystemAgentSurface(
  env: NodeJS.ProcessEnv = process.env,
): SystemAgentToolOptions["surface"] {
  const raw = env[AUROTRONE_TOOLS_MCP_SYSTEM_AGENT_SURFACE_ENV]?.trim();
  if (!raw || raw === "cli") {
    return "cli";
  }
  if (raw === "gateway") {
    return "gateway";
  }
  throw new Error(`${AUROTRONE_TOOLS_MCP_SYSTEM_AGENT_SURFACE_ENV} must be "cli" or "gateway"`);
}

export function resolveAurotroneToolsMcpSystemAgentApproval(env: NodeJS.ProcessEnv = process.env): {
  approvalArmed: boolean;
  proposalRef: { current?: string };
  operatorApprovalOnly?: boolean;
} {
  const pendingProposal = env[AUROTRONE_TOOLS_MCP_SYSTEM_AGENT_PROPOSAL_ENV]?.trim();
  const armedValue = env[AUROTRONE_TOOLS_MCP_SYSTEM_AGENT_APPROVAL_ARMED_ENV]?.trim();
  return {
    approvalArmed: armedValue === "1",
    proposalRef: pendingProposal ? { current: pendingProposal } : {},
    ...(armedValue === APPROVAL_ARMED_OPERATOR_ONLY_VALUE ? { operatorApprovalOnly: true } : {}),
  };
}

function resolveAurotroneToolsServeCommand(): { command: string; args: string[] } {
  const packageRoot = resolveAurotronePackageRootSync({
    argv1: process.argv[1],
    moduleUrl: import.meta.url,
    cwd: process.cwd(),
  });
  if (!packageRoot) {
    throw new Error("aurotrone-tools MCP: could not resolve the Aurotrone package root");
  }
  return {
    command: process.execPath,
    args: resolveRuntimeWorkerArgv(
      resolvePackageRuntimeProcessEntrypointUrl("aurotroneToolsServe", packageRoot),
    ),
  };
}

export function buildSystemAgentToolsMcpServerConfig(
  options: SystemAgentToolOptions,
): BundleMcpConfig {
  const entry = resolveAurotroneToolsServeCommand();
  const pendingProposal = options.proposalRef?.current;
  return {
    mcpServers: {
      aurotrone: {
        command: entry.command,
        args: options.agentId
          ? [...entry.args, "--aurotrone-agent-id", options.agentId]
          : entry.args,
        env: {
          [AUROTRONE_TOOLS_MCP_TOOLS_ENV]: "aurotrone" satisfies AurotroneToolsMcpToolId,
          [AUROTRONE_TOOLS_MCP_SYSTEM_AGENT_SURFACE_ENV]: options.surface,
          ...(options.operatorApprovalOnly === true
            ? {
                [AUROTRONE_TOOLS_MCP_SYSTEM_AGENT_APPROVAL_ARMED_ENV]:
                  APPROVAL_ARMED_OPERATOR_ONLY_VALUE,
              }
            : options.approvalArmed === true
              ? { [AUROTRONE_TOOLS_MCP_SYSTEM_AGENT_APPROVAL_ARMED_ENV]: "1" }
              : {}),
          ...(pendingProposal
            ? { [AUROTRONE_TOOLS_MCP_SYSTEM_AGENT_PROPOSAL_ENV]: pendingProposal }
            : {}),
        },
      },
    },
  };
}
