import { pathToFileURL } from "node:url";
import { resolveEffectiveToolPolicy } from "../agents/agent-tools.policy.js";
import { resolveRequesterToolPolicies } from "../agents/requester-tool-policy.js";
import { withPreparedSessionCapabilityRead } from "../agents/subagents/spawn/subagent-session-store.js";
import { isToolAllowedByPolicies } from "../agents/tool-policy-match.js";
import {
  applyToolPolicyPipeline,
  buildDefaultToolPolicyPipelineSteps,
} from "../agents/tool-policy-pipeline.js";
import { mergeAlsoAllowPolicy, resolveToolProfilePolicy } from "../agents/tool-policy.js";
import { AUTOMATIONS_TOOL_NAME } from "../agents/tools/automations-tool-name.js";
import type { AnyAgentTool } from "../agents/tools/common.js";
import { createCronTool } from "../agents/tools/cron-tool.js";
import { createSystemAgentTool } from "../agents/tools/system-agent-tool.js";
import { captureRuntimeConfigAsyncReader, getRuntimeConfig } from "../config/config.js";
import { readCurrentConfigForPolicyCheckAsync } from "../config/io.runtime.js";
import { resolveConfigPath } from "../config/paths.js";
import type { AurotroneConfig } from "../config/types.aurotrone.js";
import { operatorRefusalText } from "../gateway/operator-refusal.js";
import { formatErrorMessage } from "../infra/errors.js";
import { logWarn } from "../logger.js";
import { routeLogsToStderr } from "../logging/console.js";
import {
  AUROTRONE_TOOLS_MCP_AGENT_SESSION_KEY_ENV,
  resolveToolsMcpAgentSessionKey as resolveAurotroneToolsMcpAgentSessionKey,
  resolveToolsMcpAgentId,
  resolveToolsMcpSessionContext,
} from "./agent-session-env.js";
import {
  resolveAurotroneToolsMcpSystemAgentApproval,
  resolveAurotroneToolsMcpSystemAgentSurface,
  resolveAurotroneToolsMcpToolSelection,
} from "./aurotrone-tools-serve-config.js";
import { connectToolsMcpServerToStdio, createToolsMcpServer } from "./tools-stdio-server.js";

export {
  AUROTRONE_TOOLS_MCP_SYSTEM_AGENT_SURFACE_ENV,
  AUROTRONE_TOOLS_MCP_TOOLS_ENV,
} from "./aurotrone-tools-serve-config.js";

export { AUROTRONE_TOOLS_MCP_AGENT_SESSION_KEY_ENV } from "./agent-session-env.js";

export async function resolveAurotroneToolsForMcp(
  params: {
    agentId?: string;
    config?: AurotroneConfig;
  } = {},
): Promise<AnyAgentTool[]> {
  const selection = resolveAurotroneToolsMcpToolSelection();
  const agentSessionKey = resolveAurotroneToolsMcpAgentSessionKey();
  const tools = selection.map((tool) => {
    if (tool === "aurotrone") {
      return createSystemAgentTool({
        agentId: params.agentId,
        surface: resolveAurotroneToolsMcpSystemAgentSurface(),
        ...resolveAurotroneToolsMcpSystemAgentApproval(),
      });
    }
    if (!agentSessionKey) {
      throw new Error(`${AUROTRONE_TOOLS_MCP_AGENT_SESSION_KEY_ENV} is required`);
    }
    const context = resolveToolsMcpSessionContext({ agentSessionKey, agentId: params.agentId });
    return createCronTool({
      agentSessionKey,
      agentId: context.agentId,
      config: params.config ?? getRuntimeConfig(),
      creatorToolAllowlist: [{ name: AUTOMATIONS_TOOL_NAME }],
    });
  });
  if (!agentSessionKey) {
    return tools;
  }
  const { agentId } = resolveToolsMcpSessionContext({ agentSessionKey, agentId: params.agentId });
  const scope = { agentSessionKey, agentId };
  const allowed = await filterToolsByPolicy(tools, {
    ...scope,
    config: params.config ?? getRuntimeConfig(),
  });
  return allowed.map((tool) =>
    Object.assign({}, tool, {
      execute: async (...args: Parameters<AnyAgentTool["execute"]>) => {
        const config = await readCurrentConfigForPolicyCheckAsync({
          configPath: resolveConfigPath(),
          env: process.env,
        });
        if ((await filterToolsByPolicy([tool], { ...scope, config })).length === 0) {
          throw new Error(operatorRefusalText("tool-policy-denies", `call ${tool.name}`));
        }
        return await tool.execute(...args);
      },
    }),
  );
}

async function filterToolsByPolicy(
  tools: AnyAgentTool[],
  params: { agentSessionKey: string; agentId?: string; config: AurotroneConfig },
): Promise<AnyAgentTool[]> {
  const { agentSessionKey, agentId, config } = params;
  const effective = resolveEffectiveToolPolicy({ config, agentId, sessionKey: agentSessionKey });
  const configuredTools = applyToolPolicyPipeline({
    tools,
    toolMeta: () => undefined,
    warn: logWarn,
    steps: buildDefaultToolPolicyPipelineSteps({
      profilePolicy: mergeAlsoAllowPolicy(
        resolveToolProfilePolicy(effective.profile),
        effective.profileAlsoAllow,
      ),
      profile: effective.profile,
      globalPolicy: effective.globalPolicy,
      agentPolicy: effective.agentPolicy,
      agentId: effective.agentId,
    }).map((step) => Object.assign({}, step, { suppressUnavailableCoreToolWarning: true })),
  });
  const requesterPolicies = await withPreparedSessionCapabilityRead(() =>
    resolveRequesterToolPolicies({
      config,
      agentId,
      sessionKey: agentSessionKey,
      senderPolicyMode: "never",
    }),
  );
  return configuredTools.filter((tool) =>
    isToolAllowedByPolicies(tool.name, [
      requesterPolicies.groupPolicy,
      requesterPolicies.senderPolicy,
      requesterPolicies.subagentPolicy,
      requesterPolicies.inheritedToolPolicy,
    ]),
  );
}

async function serveAurotroneToolsMcp(): Promise<void> {
  routeLogsToStderr();
  const { selectStandaloneProcessDatabaseEngine } =
    await import("../commands/config-preflight-snapshot.js");
  await selectStandaloneProcessDatabaseEngine();
  const server = createToolsMcpServer({
    name: "aurotrone-tools",
    tools: await resolveAurotroneToolsForMcp({
      agentId: resolveToolsMcpAgentId(),
      config: await captureRuntimeConfigAsyncReader()(),
    }),
  });
  await connectToolsMcpServerToStdio(server);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  serveAurotroneToolsMcp().catch((err: unknown) => {
    process.stderr.write(`aurotrone-tools-serve: ${formatErrorMessage(err)}\n`);
    process.exitCode = 1;
  });
}
