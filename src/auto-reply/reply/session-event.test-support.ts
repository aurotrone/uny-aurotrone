import { expectDefined } from "@aurotrone/normalization-core/expect";
import type { TestContext } from "vitest";
import {
  applyEmbeddedToolGrant,
  resolveHostToolConstructionPlan,
} from "../../agents/embedded-agent-runner/run/attempt-tool-grant.js";
import { buildEmbeddedAttemptToolRunContext } from "../../agents/embedded-agent-runner/run/attempt-tool-run-context.js";
import type { RunEmbeddedAgentParams } from "../../agents/embedded-agent-runner/run/params.js";
import { createEmbeddedRunProgressController } from "../../agents/embedded-agent-runner/run/progress-controller.js";
import { createAgentHarnessHostCapabilities } from "../../agents/harness/host-capability.js";
import { resolveAttemptWorkspaceSandbox } from "../../agents/workspace-sandbox.js";
import { setRuntimeConfigSnapshot } from "../../config/runtime-snapshot.js";
import type { AurotroneConfig } from "../../config/types.aurotrone.js";
import { recordSessionStateEventAsync } from "../../sessions/session-state-events.js";
import { projectToolGrant, isExactToolGrant, toolGrantNames } from "../../shared/tool-grant.js";
import { openAurotroneStateDatabase } from "../../state/aurotrone-state-db.js";
import {
  withAurotroneTestState,
  type AurotroneTestState,
} from "../../test-utils/aurotrone-test-state.js";
import { createReplyAgentDefaults } from "./get-reply-config.test-support.js";

export async function configureEventState(
  state: AurotroneTestState,
  overrides: Partial<AurotroneConfig> = {},
) {
  const config: AurotroneConfig = {
    agents: {
      entries: { main: { workspace: state.workspaceDir } },
      defaults: createReplyAgentDefaults(state.workspaceDir),
    },
    plugins: { enabled: false },
    skills: { load: { watch: false } },
    ...overrides,
  };
  setRuntimeConfigSnapshot(config);
  await state.writeConfig(config);
  openAurotroneStateDatabase();
  return config;
}

export async function recordWatchEvents(child: string, sessionId: string) {
  const input = {
    sessionKey: child,
    sessionId,
    agentId: "main",
    kind: "human_direct_message" as const,
    actorType: "human" as const,
    summary: "Other actor changed the watched session",
    watcherSessionKeys: [],
  };
  return {
    child,
    frozen: expectDefined(await recordSessionStateEventAsync(input), "frozen event"),
    newer: expectDefined(await recordSessionStateEventAsync(input), "newer event"),
  };
}

export async function startEmbeddedTurn(params: RunEmbeddedAgentParams, label: string) {
  const admission = expectDefined(params.preparedRunAdmission, label);
  const context = await admission.admit("gateway", params.runId);
  params.onExecutionPhase?.({ phase: "model_call_started" });
  await params.onExecutionStarted?.();
  await params.onAgentEvent?.({ stream: "lifecycle", data: { phase: "start" } });
  return context;
}

export function runEventFixture(
  label: string,
  onTestFinished: TestContext["onTestFinished"],
  run: (state: AurotroneTestState) => Promise<void>,
) {
  const work = withAurotroneTestState({ label, env: { AUROTRONE_TEST_FAST: "0" } }, run);
  onTestFinished(async () => {
    await Promise.allSettled([work]);
  });
  return work;
}

export function buildEventToolRunContext(params: RunEmbeddedAgentParams) {
  const context = buildEmbeddedAttemptToolRunContext({
    ...params,
    toolsAllow: toolGrantNames(params.toolsAllow),
    fastMode: createEmbeddedRunProgressController({
      attempt: params,
      startedAtMs: Date.now(),
      noteLaneTaskProgress: () => {},
    }).resolveAttemptFastModeParam(),
    model:
      params.provider && params.model ? { provider: params.provider, id: params.model } : undefined,
  });
  return {
    runtimeToolAllowlist: isExactToolGrant(params.toolsAllow)
      ? params.toolsAllow
      : context.runtimeToolAllowlist,
    surface: context,
  };
}

export async function openEventToolHost(
  params: RunEmbeddedAgentParams,
  label: string,
  options: { includeAurotroneTools?: boolean } = {},
) {
  const admittedRunContext = await startEmbeddedTurn(params, label);
  const { permissionMode, sessionRoot } = admittedRunContext.executionGrant ?? {};
  const workspace = await resolveAttemptWorkspaceSandbox({
    ...params,
    permissionMode,
    sessionRoot,
    admittedRunContext,
  });
  const host = createAgentHarnessHostCapabilities({
    attempt: {
      admittedRunContext,
      runId: params.runId,
      abortSignal: params.abortSignal,
      config: params.config,
      agentId: params.agentId,
      sessionId: params.sessionId,
      sessionKey: params.sessionKey,
      sessionTarget: params.sessionTarget,
      permissionMode,
      requireWorkspaceOnly: params.requireWorkspaceOnly,
      sessionRoot: workspace.sessionPermissionRoot,
      workspaceDir: params.workspaceDir,
      bootstrapWorkspaceDir: params.bootstrapWorkspaceDir,
      cwd: params.cwd,
      sandboxAgentId: params.sandboxAgentId,
      skillsSnapshot: params.skillsSnapshot,
      toolExecutionAllow: params.toolExecutionAllow,
      ...projectToolGrant(params.toolsAllow),
      runtimePluginToolGrant: params.runtimePluginToolGrant,
      trigger: params.trigger,
      senderIsOwner: params.senderIsOwner,
      messageChannel: params.messageChannel,
      messageProvider: params.messageProvider,
      agentAccountId: params.agentAccountId,
    },
    pluginId: "aurotrone",
  });
  const createToolSurface = expectDefined(
    host.capabilities.createToolSurface,
    "managed tool surface",
  );
  const toolRunContext = buildEventToolRunContext(params);
  const construction = resolveHostToolConstructionPlan({
    toolsAllow: toolRunContext.runtimeToolAllowlist,
  });
  const tools = applyEmbeddedToolGrant(
    createToolSurface({
      ...toolRunContext.surface,
      config: params.config,
      agentId: params.agentId,
      sessionId: params.sessionId,
      sessionKey: params.sessionKey,
      workspaceDir: workspace.effectiveWorkspace,
      cwd: workspace.effectiveCwd,
      sessionPermissionPolicy: workspace.sessionPermissionPolicy,
      toolConstructionPlan: {
        ...construction.codingToolConstructionPlan,
        includeShellTools: false,
        includeChannelTools: false,
        includeAurotroneTools: options.includeAurotroneTools === true,
        includePluginTools: false,
      },
    }),
    construction.runtimeToolAllowlist,
  );
  return { admittedRunContext, tools, close: () => host.close() };
}
