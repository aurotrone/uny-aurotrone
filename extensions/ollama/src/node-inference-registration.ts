import {
  createLazyRuntimeModule,
  createLazyRuntimeSurface,
} from "aurotrone/plugin-sdk/lazy-runtime";
import type {
  AnyAgentTool,
  AurotronePluginApi,
  AurotronePluginNodeHostCommand,
  AurotronePluginNodeInvokePolicy,
} from "aurotrone/plugin-sdk/plugin-entry";
import {
  OLLAMA_CHAT_COMMAND,
  OLLAMA_MODELS_COMMAND,
  OLLAMA_NODE_INFERENCE_CAPABILITY,
  OLLAMA_NODE_INFERENCE_COMMANDS,
  OLLAMA_NODE_INFERENCE_DEFAULT_PLATFORMS,
  ollamaNodeInferenceToolDefinition,
} from "./node-inference-contract.js";

const loadOllamaNodeInference = createLazyRuntimeModule(() => import("./node-inference.js"));

function createLazyNodeHostCommand(
  command: (typeof OLLAMA_NODE_INFERENCE_COMMANDS)[number],
): AurotronePluginNodeHostCommand {
  const loadRuntimeCommand = createLazyRuntimeSurface(loadOllamaNodeInference, (runtime) => {
    const runtimeCommand = runtime
      .createOllamaNodeHostCommands()
      .find((candidate) => candidate.command === command);
    if (!runtimeCommand) {
      throw new Error(`Ollama node inference runtime missing ${command}`);
    }
    return runtimeCommand;
  });
  return {
    command,
    cap: OLLAMA_NODE_INFERENCE_CAPABILITY,
    hasActiveWork: () => false,
    handle: async (paramsJSON, io, context) => {
      const runtimeCommand = await loadRuntimeCommand();
      return await runtimeCommand.handle(paramsJSON, io, context);
    },
  };
}

export function createLazyOllamaNodeHostCommands(): AurotronePluginNodeHostCommand[] {
  return [
    createLazyNodeHostCommand(OLLAMA_MODELS_COMMAND),
    createLazyNodeHostCommand(OLLAMA_CHAT_COMMAND),
  ];
}

export function createOllamaNodeInvokePolicy(): AurotronePluginNodeInvokePolicy {
  return {
    commands: [...OLLAMA_NODE_INFERENCE_COMMANDS],
    defaultPlatforms: [...OLLAMA_NODE_INFERENCE_DEFAULT_PLATFORMS],
    handle: async (ctx) => await ctx.invokeNode(),
  };
}

export function createLazyOllamaNodeInferenceTool(api: AurotronePluginApi): AnyAgentTool {
  const loadTool = createLazyRuntimeSurface(loadOllamaNodeInference, (runtime) =>
    runtime.createOllamaNodeInferenceTool(api),
  );
  return {
    ...ollamaNodeInferenceToolDefinition,
    execute: async (...args) => {
      const tool = await loadTool();
      return await tool.execute(...args);
    },
  };
}
