import type { Tool as SdkTool, ToolInvocation } from "@microsoft/copilot-sdk";
import { expectDefined } from "@aurotrone/normalization-core";
import { createAurotroneCodingTools as createRealAurotroneCodingTools } from "aurotrone/plugin-sdk/agent-harness";
import type { AnyAgentTool } from "aurotrone/plugin-sdk/agent-harness-runtime";
import { createCopilotTestHostCapabilities } from "./host-capability.test-support.js";
import { createCopilotToolBridge as createCopilotToolBridgeImpl } from "./tool-bridge.js";

type CopilotToolBridgeInput = Parameters<typeof createCopilotToolBridgeImpl>[0];
type CopilotToolBridgeAttemptParams = NonNullable<CopilotToolBridgeInput["attemptParams"]>;
type CopilotToolBridgeTestInput = Omit<
  CopilotToolBridgeInput,
  "agentId" | "attemptParams" | "modelId" | "modelProvider" | "sessionId" | "spawnWorkspaceDir"
> &
  Partial<Pick<CopilotToolBridgeInput, "agentId" | "modelId" | "modelProvider" | "sessionId">> & {
    createAurotroneCodingTools?: typeof createRealAurotroneCodingTools;
    sessionKey?: string;
    abortSignal?: AbortSignal;
    spawnWorkspaceDir?: CopilotToolBridgeInput["spawnWorkspaceDir"];
    attemptParams?: Omit<CopilotToolBridgeAttemptParams, "hostCapabilities"> &
      Partial<Pick<CopilotToolBridgeAttemptParams, "hostCapabilities">>;
  };
export type CopilotCodingToolsOptions = NonNullable<
  Parameters<typeof createRealAurotroneCodingTools>[0]
>;
const testHostCapabilities = createCopilotTestHostCapabilities(createRealAurotroneCodingTools);

export function createCopilotToolBridge(input: CopilotToolBridgeTestInput) {
  const { attemptParams, createAurotroneCodingTools, sessionKey, abortSignal, ...baseInput } = input;
  const preparedInput: CopilotToolBridgeInput = {
    agentId: "agent-1",
    modelId: "gpt-4o",
    modelProvider: "github-copilot",
    sessionId: "session-1",
    spawnWorkspaceDir: undefined,
    ...baseInput,
    attemptParams: {
      authProfileStore: { version: 1, profiles: {} },
      ...attemptParams,
      sessionKey: attemptParams?.sessionKey ?? sessionKey,
      abortSignal: abortSignal ?? attemptParams?.abortSignal,
      hostCapabilities:
        attemptParams?.hostCapabilities ??
        (createAurotroneCodingTools
          ? createCopilotTestHostCapabilities(createAurotroneCodingTools)
          : testHostCapabilities),
    },
  };
  return createCopilotToolBridgeImpl(preparedInput);
}
type ConvertToolOptions = Pick<CopilotToolBridgeInput, "onToolCompleted"> &
  Pick<CopilotToolBridgeAttemptParams, "abortSignal"> & {
    onAgentToolResult?: NonNullable<CopilotToolBridgeInput["attemptParams"]>["onAgentToolResult"];
    observeToolTerminal?: NonNullable<
      CopilotToolBridgeInput["attemptParams"]
    >["observeToolTerminal"];
  };

export async function convertAurotroneToolToSdkToolForTest(
  sourceTool: AnyAgentTool,
  options: ConvertToolOptions,
): Promise<SdkTool> {
  const bridge = await createCopilotToolBridge({
    abortSignal: options.abortSignal,
    allowModelTools: true,
    attemptParams: {
      config: { tools: { toolSearch: false } },
      ...(options.onAgentToolResult ? { onAgentToolResult: options.onAgentToolResult } : {}),
      ...(options.observeToolTerminal ? { observeToolTerminal: options.observeToolTerminal } : {}),
    },
    createAurotroneCodingTools: () => [sourceTool],
    modelId: "gpt-test",
    onToolCompleted: options.onToolCompleted,
  });
  return expectDefined(bridge.promptToolPolicy.apply().tools[0], "Copilot SDK tool");
}

export function makeInvocation(overrides: Partial<ToolInvocation> = {}): ToolInvocation {
  return {
    arguments: { value: "input" },
    sessionId: "session-1",
    toolCallId: "call-1",
    toolName: "tool-a",
    ...overrides,
  };
}

export function runSdkTool(tool: SdkTool, args: unknown, invocation = makeInvocation()) {
  if (!tool.handler) {
    throw new Error(`SDK tool '${tool.name}' has no handler`);
  }
  return tool.handler(args, invocation);
}
