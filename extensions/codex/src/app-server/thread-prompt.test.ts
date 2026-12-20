import * as runtime from "aurotrone/plugin-sdk/agent-harness-runtime";
import type { ProviderPlugin } from "aurotrone/plugin-sdk/plugin-entry";
import { describe, expect, it, vi } from "vitest";
import { createCodexDynamicToolSpecs, projectCodexDynamicTools } from "./dynamic-tool-catalog.js";
import {
  CODEX_AUROTRONE_DIRECT_DYNAMIC_TOOL_NAMESPACE,
  type CodexDynamicToolFunctionSpec,
  type CodexDynamicToolSpec,
  type JsonObject,
} from "./protocol.js";
import {
  buildDeveloperInstructions,
  prepareCodexThreadPrompt,
  resolveCodexAurotroneBaseInstructions,
  type CodexThreadPromptContext,
} from "./thread-prompt.js";

function tool(
  name: string,
  properties: JsonObject = {},
  deferLoading = false,
): CodexDynamicToolFunctionSpec {
  return {
    type: "function",
    name,
    description: name,
    inputSchema: { type: "object", properties },
    deferLoading,
  };
}

function namespace(tools: CodexDynamicToolFunctionSpec[], name = "aurotrone"): CodexDynamicToolSpec {
  return { type: "namespace", name, description: "Aurotrone tools", tools };
}

const spawnTool = tool("sessions_spawn", {
  runtime: { type: "string", enum: ["subagent", "acp"] },
});
const delegationTools = [
  spawnTool,
  tool("sessions_send"),
  tool("subagents"),
  namespace([tool("sessions_yield")], CODEX_AUROTRONE_DIRECT_DYNAMIC_TOOL_NAMESPACE),
];

function render(
  params: Partial<CodexThreadPromptContext> = {},
  options: Parameters<typeof buildDeveloperInstructions>[1] = {},
) {
  return buildDeveloperInstructions(
    {
      agentId: "main",
      config: {},
      modelId: "gpt-5.6-luna",
      sessionKey: "agent:main:main",
      sourceReplyDeliveryMode: "automatic",
      ...params,
    },
    {
      dynamicTools: delegationTools,
      ...options,
    },
  );
}

describe("buildDeveloperInstructions deferred tool discovery", () => {
  it("reuses native preparation across renders without changing prompt ownership", () => {
    const params = { config: {}, agentId: "main", modelId: "gpt-5.5" };
    const expected = resolveCodexAurotroneBaseInstructions(params, {
      nativeModelProvider: "custom-native",
      preparedRuntimePrompt: prepareCodexThreadPrompt(params, {
        provider: "custom-native",
        modelId: params.modelId,
      }),
    });
    const build = vi.spyOn(runtime, "buildAgentRuntimePlan");
    try {
      const prepared = prepareCodexThreadPrompt(params, {
        provider: "custom-native",
        modelId: "gpt-5.5",
      });
      expect(Object.isFrozen(prepared)).toBe(true);
      expect(prepared.modelProfile?.resolved.context).toMatchObject({
        providerId: "custom-native",
        canonicalModelId: "gpt-5.5",
        runtime: "codex",
      });
      expect(prepared.modelProfile?.toolSearch).toBeUndefined();
      for (let renderIndex = 0; renderIndex < 2; renderIndex++) {
        expect(
          resolveCodexAurotroneBaseInstructions(params, {
            nativeModelProvider: "openai",
            preparedRuntimePrompt: prepared,
          }),
        ).toBe(expected);
      }
      expect(
        resolveCodexAurotroneBaseInstructions(params, {
          nativeModelProvider: "openai",
          preparedRuntimePrompt: { prompt: undefined },
        }),
      ).toBe(resolveCodexAurotroneBaseInstructions(params, {}));
      expect(
        resolveCodexAurotroneBaseInstructions(params, {
          preparedRuntimePrompt: { modelProfile: prepared.modelProfile },
        }),
      ).toBe(resolveCodexAurotroneBaseInstructions(params, {}));
      expect(build).toHaveBeenCalledTimes(1);
      const replacement = prepareCodexThreadPrompt(params, {
        provider: "replacement-native",
        modelId: "replacement-model",
      });
      expect(build).toHaveBeenCalledTimes(2);
      expect(replacement.modelProfile?.resolved.context.providerId).toBe("replacement-native");
      expect(prepared.modelProfile?.resolved.context.providerId).toBe("custom-native");
    } finally {
      build.mockRestore();
    }
  });

  it("passes the selected native profile through the retained OpenAI prompt owner", () => {
    const owner = vi.fn(() => ({ stablePrefix: "OpenAI-owned marker" }));
    const providerRuntimeHandle = {
      provider: "openai",
      modelId: "gpt-5.4",
      prepared: true,
      plugin: { id: "openai", label: "OpenAI", auth: [], resolveSystemPromptContribution: owner },
    } satisfies NonNullable<
      Parameters<typeof runtime.buildAgentRuntimePlan>[0]["providerRuntimeHandle"]
    > & { plugin: ProviderPlugin };
    const outer = runtime.buildAgentRuntimePlan({
      provider: "openai",
      modelId: "gpt-5.4",
      harnessRuntime: "codex",
      config: {},
      providerRuntimeHandle,
    });
    const params = { config: {}, modelId: "gpt-5.4", runtimePlan: outer };
    const prepared = prepareCodexThreadPrompt(params, {
      provider: "aurotrone_token_sharing",
      modelId: "gpt-5.4",
    });
    const resolve = vi.spyOn(outer.prompt, "resolveSystemPromptContribution");
    try {
      const rendered = resolveCodexAurotroneBaseInstructions(params, {
        preparedRuntimePrompt: prepared,
      });
      expect(rendered).toContain("OpenAI-owned marker");
      expect(owner).toHaveBeenCalledOnce();
      expect(prepared.modelProfile?.resolved.context.providerId).toBe("aurotrone_token_sharing");
      expect(resolve).toHaveBeenCalledWith(expect.objectContaining({ provider: "openai" }), {
        modelProfile: prepared.modelProfile,
      });
    } finally {
      resolve.mockRestore();
    }
  });

  it.each<[string, Partial<CodexThreadPromptContext>, number]>([
    ["full", {}, 0],
    ["minimal", { promptMode: "minimal" }, 0],
    ["none", { promptMode: "none" }, 1],
    ["ring-zero", { toolsAllow: ["aurotrone"] }, 1],
  ])("keeps developer-carrier policy only without a base: %s", (_mode, params, count) => {
    const instructions = render(params, { dynamicTools: [], hostSystemAgentActive: true });
    expect(instructions.match(/Permission blocks:/g) ?? []).toHaveLength(count);
  });

  it.each(["full", "minimal"] as const)(
    "keeps native JavaScript distinct from Aurotrone shell access (%s)",
    (promptMode) => {
      const params = { agentId: "main", config: {}, modelId: "gpt-5.5", promptMode };
      const native = resolveCodexAurotroneBaseInstructions(params, {
        dynamicTools: [tool("message")],
      });
      expect(native).toContain("functions.exec");
      expect(native).not.toContain("Use exec or SSH");
      expect(native).toContain("verify the target is not this Gateway");
      expect(native).toContain("the `aurotrone` control tool targets only this Gateway");
      const direct = resolveCodexAurotroneBaseInstructions(params, {
        nativeCodeModeEnabled: false,
        dynamicTools: [namespace([tool("exec")])],
      });
      expect(direct).not.toContain("functions.exec");
      expect(direct).toContain("Use exec or SSH");
      expect(direct?.match(/verify the target is not this Gateway/gu)).toHaveLength(1);
    },
  );

  it("renders the provider's stable policy into the base instructions", () => {
    const base = resolveCodexAurotroneBaseInstructions(
      {
        agentId: "main",
        config: {},
        modelId: "gpt-5.6-luna",
        runtimePlan: {
          prompt: {
            provider: "openai",
            resolveSystemPromptContribution: (context: object) => ({
              stablePrefix: JSON.stringify(context),
            }),
          },
        } as unknown as CodexThreadPromptContext["runtimePlan"],
      },
      { dynamicTools: [] },
    );
    expect(base).toContain(`"provider":"openai","modelId":"gpt-5.6-luna","promptMode":"full"`);
  });

  it("resolves supervised guidance from the native provider without an outer plan", () => {
    const supervised = {
      agentId: "main",
      config: { plugins: { entries: { openai: { config: { personality: "off" } } } } },
      modelId: "gpt-5.5",
    };
    const openai = resolveCodexAurotroneBaseInstructions(supervised, {
      nativeModelProvider: "openai",
      preparedRuntimePrompt: prepareCodexThreadPrompt(supervised, {
        provider: "openai",
        modelId: supervised.modelId,
      }),
    });
    expect(openai).toContain("<execution_policy>");
    expect(openai).not.toContain("## Interaction Style");
    expect(
      resolveCodexAurotroneBaseInstructions(supervised, {
        nativeModelProvider: "custom-native",
        preparedRuntimePrompt: prepareCodexThreadPrompt(supervised, {
          provider: "custom-native",
          modelId: supervised.modelId,
        }),
      }),
    ).toContain("## Interaction Style");
    expect(
      resolveCodexAurotroneBaseInstructions(supervised, { nativeModelProvider: "openai" }),
    ).not.toContain("<execution_policy>");
    expect(resolveCodexAurotroneBaseInstructions(supervised, {})).not.toContain(
      "<execution_policy>",
    );
  });

  it.each([
    [false, false, false, false],
    [true, false, false, false],
    [false, false, true, false],
    [true, false, true, false],
    [true, true, false, false],
    [true, false, false, true],
  ] as const)(
    "selects discovery (JavaScript: %s, code-only: %s, restricted: %s, large: %s)",
    (enabled, codeOnly, restricted, large) => {
      const dynamicTools = codeOnly
        ? []
        : restricted
          ? [tool("message")]
          : large
            ? createCodexDynamicToolSpecs({
                entries: projectCodexDynamicTools([
                  {
                    name: "message",
                    description: "message",
                    parameters: { type: "object", properties: {} },
                  },
                  ...Array.from({ length: 51 }, (_, index) => ({
                    name: `core_${index}`,
                    description: "core",
                    parameters: { type: "object", properties: {} },
                  })),
                  ...Array.from({ length: 40 * 33 }, (_, index) => ({
                    name: `svc${Math.floor(index / 33)}__op_${index % 33}`,
                    description: "op",
                    parameters: { type: "object", properties: {} },
                  })),
                ]).tools,
                loading: "searchable",
                directToolNames: ["message"],
              })
            : [namespace([tool("dashboard", {}, true)])];
      const instructions = render(
        restricted ? { toolsAllow: ["message"], sourceReplyDeliveryMode: "message_tool_only" } : {},
        { nativeCodeModeEnabled: enabled, nativeCodeModeOnlyEnabled: codeOnly, dynamicTools },
      );
      if (restricted || codeOnly) {
        for (const name of ["ALL_TOOLS", "`tool_search`"]) {
          expect(instructions).not.toContain(name);
        }
      } else {
        expect(instructions.includes("ALL_TOOLS")).toBe(enabled);
        expect(instructions).toContain(large ? "svc0" : "aurotrone.dashboard");
      }
      if (large) {
        const line =
          instructions.split("\n").find((entry) => entry.startsWith("Deferred searchable")) ?? "";
        expect(Buffer.byteLength(line, "utf8")).toBeLessThanOrEqual(4096);
        for (let server = 0; server < 40; server += 1) {
          expect(line).toMatch(new RegExp(`svc${server}(?: \\(|__)`));
        }
        expect(line).toContain("aurotrone.core_0,");
        expect(line).not.toContain("aurotrone.message");
        expect(instructions).toContain("`tool_search`");
      }
    },
  );

  it("keeps core names and counts folded servers when an MCP server is named aurotrone", () => {
    const params = { type: "object", properties: {} };
    const dynamicTools = createCodexDynamicToolSpecs({
      entries: projectCodexDynamicTools(
        [
          "message",
          "web_search",
          ...Array.from({ length: 50 }, (_, index) => `core_tool_${index}`),
          ...Array.from({ length: 200 }, (_, index) => `aurotrone__op_${index}`),
          ...Array.from({ length: 300 }, (_, index) => `s${String(index).padStart(3, "0")}__op`),
        ].map((name) => ({ name, description: name, parameters: params })),
      ).tools,
      loading: "searchable",
      directToolNames: ["message"],
    });
    const instructions = render({}, { nativeCodeModeEnabled: true, dynamicTools });
    const line =
      instructions.split("\n").find((entry) => entry.startsWith("Deferred searchable")) ?? "";
    expect(Buffer.byteLength(line, "utf8")).toBeLessThanOrEqual(4096);
    expect(line).toContain("aurotrone.web_search,");
    expect(line).toContain("aurotrone.core_tool_49,");
    expect(line).not.toContain("aurotrone.message");
    expect(line).toContain("aurotrone (200 tools)");
    expect(line).not.toContain("\x00");
    const folded = /, (\d+) more groups \((\d+) tools\)\.$/.exec(line);
    const shown = line.match(/\bs\d{3}(?= \(|__)/g) ?? [];
    expect(new Set(shown).size).toBe(shown.length);
    expect(Number(folded?.[1])).toBe(300 - shown.length);
    expect(Number(folded?.[2])).toBe(300 - shown.length);
  });
});

describe("buildDeveloperInstructions delegation guidance", () => {
  it.each<Partial<CodexThreadPromptContext>>([
    { delegationCapability: "report_only" },
    { disableTools: true },
    { toolsAllow: [] },
  ])("does not advertise delegation when delegation is disabled (%j)", (overrides) => {
    const instructions = render(overrides);
    expect(instructions).not.toContain("sessions_spawn");
  });

  it("omits discovery and delegation guidance for an explicitly empty tool allowlist", () => {
    const instructions = render({ toolsAllow: [] }, { dynamicTools: [] });

    expect(instructions).not.toContain("ALL_TOOLS");
    expect(instructions).not.toContain("`tool_search`");
  });

  it.each([false, true])(
    "routes session creation from available tools in suggest mode (deferred: %s)",
    (deferLoading) => {
      const renderCreation = (createAvailable: boolean) =>
        render(
          { sessionKey: "agent:main:dashboard:task" },
          {
            dynamicTools: [
              ...delegationTools,
              namespace([
                tool(createAvailable ? "sessions_create" : "sessions", {}, deferLoading),
                tool("suggest_task", {}, deferLoading),
              ]),
            ],
          },
        );
      const instructions = renderCreation(true);

      expect(instructions).toContain("`aurotrone.sessions_create`");
      const helperRoute = instructions
        .split("\n")
        .find((line) => line.includes("`sessions_spawn`"));
      expect(helperRoute).toContain('`sessions_spawn` with `runtime="subagent"`');
      expect(instructions).toContain(
        "`aurotrone.suggest_task` for follow-up proposals only when available this turn",
      );
      expect(instructions).not.toContain("## Delegation");
      expect(renderCreation(false)).not.toContain("`aurotrone.sessions_create`");
    },
  );

  it("omits the policy for prompt mode none", () => {
    expect(render({ promptMode: "none" })).not.toContain("## Delegation");
  });
});

describe("buildDeveloperInstructions UI presentation guidance", () => {
  const uiTools = ["screen", "show_widget", "dashboard", "portal", "message"].map((name) =>
    tool(name, name === "message" ? { aurohub: {} } : {}, true),
  );

  it("explains the actual namespaced deferred presentation routes", () => {
    const dynamicTools = [namespace(uiTools)];
    const instructions = render({}, { dynamicTools });

    expect(instructions).toContain("## UI Presentation");
    for (const uiTool of uiTools) {
      expect(instructions).toContain(`aurotrone.${uiTool.name}`);
    }
    expect(instructions).toContain(
      '`aurotrone.message(action="send", aurohub={query:"capability"})`',
    );
  });
});

describe("buildDeveloperInstructions delivery-mode stability", () => {
  it("keeps thread policy stable with message available", () => {
    const dynamicTools = [tool("message")];
    const instructions = (["automatic", "message_tool_only", "automatic"] as const).map(
      (sourceReplyDeliveryMode) => render({ sourceReplyDeliveryMode }, { dynamicTools }),
    );

    expect(instructions[1]).toBe(instructions[0]);
    expect(instructions[2]).toBe(instructions[0]);
  });
});
