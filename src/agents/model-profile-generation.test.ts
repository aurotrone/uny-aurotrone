import { beforeAll, describe, expect, it } from "vitest";
import { loadBundledPluginFacade } from "../test-utils/bundled-plugin-public-surface.js";
import {
  resolveExtraParams,
  resolvePreparedExtraParams,
} from "./embedded-agent-runner/extra-params.js";
import { prepareModelProfilePrompt, resolveModelProfilePrompt } from "./model-profile-prompt.js";
import { prepareCandidateModelProfile } from "./model-profile-selection.js";
import type { ProviderModelProfilePolicy } from "./model-profile.types.js";
import {
  hasBuiltInReasoningDefault,
  resolveBuiltInModelProfile,
} from "./model-profiles/built-in.js";
import { buildAgentRuntimePlan } from "./runtime-plan/build.js";

let policy: ProviderModelProfilePolicy;
beforeAll(async () => {
  policy = await loadBundledPluginFacade({
    pluginId: "openai",
    artifactBasename: "provider-policy-api",
  });
});
const context = {
  providerId: "openai",
  canonicalModelId: "gpt-5.4",
  runtime: "embedded",
  task: "chat",
} as const;
const handle = {
  provider: "openai",
  modelId: "gpt-5.4",
  prepared: true as const,
  plugin: { id: "openai", label: "OpenAI", auth: [] },
};

describe("profile generation defaults", () => {
  it("gives later GPT generations the OpenAI defaults without the GPT-5 prompt", () => {
    const profile = resolveBuiltInModelProfile(
      { ...context, canonicalModelId: "gpt-6.2-sol" },
      undefined,
      policy,
    );
    expect(profile.resolved.profileId).toBe("aurotrone/openai");
    expect(profile.resolved.common?.behavior?.chat?.prompt?.instructions).toBeUndefined();
    expect(profile.resolved.common?.behavior?.chat?.defaults).toEqual({
      tools: { parallelCalls: true },
      generation: { verbosity: "low" },
    });
  });

  it("selects one leaf while inheriting the shared GPT prompt and unrelated classes", () => {
    const profile = resolveBuiltInModelProfile(
      { ...context, classes: ["caller-class"] },
      undefined,
      policy,
    );
    expect(profile.resolved.profileId).toBe("aurotrone/openai-gpt-5");
    expect(profile.resolved.ancestry.map(({ profileId }) => profileId)).toEqual([
      "aurotrone/base",
      "aurotrone/gpt-5",
      "aurotrone/openai-gpt-5",
    ]);
    const packIdentity = "aurotrone/built-in";
    expect(profile.toolSearch.origins.searchDefaultLimit).toMatchObject({
      profileId: "aurotrone/base",
      kind: "base",
      packIdentity,
      inherited: true,
    });
    expect(profile.resolved.origins).toMatchObject({
      "/behavior/chat/prompt/instructions": { profileId: "aurotrone/gpt-5", packIdentity },
      "/behavior/chat/defaults/generation/verbosity": {
        profileId: "aurotrone/openai-gpt-5",
        packIdentity,
      },
    });
    expect(profile.resolved.context.classes).toEqual(["caller-class", "aurotrone:openai-gpt-5"]);
    expect(profile.resolved.common?.behavior?.chat?.prompt?.instructions).toBeDefined();
    expect(profile.resolved.common?.behavior?.chat?.defaults).toEqual({
      tools: { parallelCalls: true },
      generation: { verbosity: "low" },
    });
  });

  it("tracks Foundry backing models without changing deployment ids or OpenAI request defaults", async () => {
    const foundry: ProviderModelProfilePolicy = await loadBundledPluginFacade({
      pluginId: "microsoft-foundry",
      artifactBasename: "provider-policy-api",
    });
    const selected = {
      provider: "microsoft-foundry",
      runtime: "aurotrone",
      modelId: "deployment",
      wireModelId: "deployment",
      policy: foundry,
    };
    const first = prepareCandidateModelProfile({
      ...selected,
      modelParams: { canonicalModelId: "gpt-5.4" },
    });
    const second = prepareCandidateModelProfile({
      ...selected,
      modelParams: { canonicalModelId: "gpt-4o" },
      previous: first,
    });
    const restored = prepareCandidateModelProfile({
      ...selected,
      modelParams: { canonicalModelId: "gpt-5.4" },
      previous: second,
    });
    const explicit = prepareCandidateModelProfile({
      ...selected,
      modelParams: { canonicalModelId: "gpt-5.4" },
      config: { agents: { defaults: { modelProfile: "aurotrone/base" } } },
      previous: restored,
    });
    for (const [prepared, gpt] of [
      [first, true],
      [second, false],
      [restored, true],
      [explicit, false],
    ] as const) {
      const { resolved } = prepared.modelProfile;
      expect(resolved.profileId).toBe(gpt ? "aurotrone/gpt-5" : "aurotrone/base");
      expect(resolved.context).toMatchObject({
        canonicalModelId: "deployment",
        wireModelId: "deployment",
      });
      const projected = resolveModelProfilePrompt(
        prepareModelProfilePrompt(resolved),
        undefined,
        selected.provider,
      );
      expect(Boolean(projected?.sectionOverrides?.interaction_style)).toBe(gpt);
      expect(resolved.common?.behavior?.chat?.defaults?.generation?.verbosity).toBeUndefined();
      expect(resolved.common?.behavior?.chat?.defaults?.tools?.parallelCalls).toBeUndefined();
    }
  });

  it("preserves the order of rejected bindings in selection diagnostics", () => {
    const { resolved } = resolveBuiltInModelProfile({ ...context, canonicalModelId: "unknown" });
    const ids = resolved.diagnostics.map(({ profileId }) => profileId);
    const sample = [
      "aurotrone/gpt-5",
      "aurotrone/openai-gpt-5",
      "aurotrone/openai",
      "aurotrone/google-gemini-3-5-flash",
      "aurotrone/moonshot-kimi-k3",
      "aurotrone/particle-1",
      "aurotrone/kimi-k3",
      "aurotrone/openrouter-deepseek-v4",
      "aurotrone/deepseek-v4-flash",
    ];
    expect(ids.filter((id) => sample.includes(id))).toEqual(sample);
    expect(ids.filter((id) => id === "aurotrone/meta-muse-spark-standard")).toHaveLength(4);
    const qwen = ids.indexOf("aurotrone/qwen-4-max");
    expect(qwen).toBeGreaterThanOrEqual(0);
    expect(ids.indexOf("aurotrone/meta-muse-spark-1-3")).toBeGreaterThan(qwen);
  });

  it("finds native reasoning defaults without treating shared prompt profiles as defaults", () => {
    expect(hasBuiltInReasoningDefault("meta", "muse")).toBe(true);
    expect(hasBuiltInReasoningDefault("meta", "embedded")).toBe(true);
    expect(hasBuiltInReasoningDefault("unknown", "muse")).toBe(false);
    expect(hasBuiltInReasoningDefault("google", "embedded")).toBe(true);
    expect(hasBuiltInReasoningDefault("google", "google-gemini-cli")).toBe(false);
    const { resolved } = resolveBuiltInModelProfile({
      providerId: "meta",
      canonicalModelId: "muse-spark-1.3",
      runtime: "muse",
      task: "chat",
    });
    expect(resolved.selection.source).toBe("model");
    expect(resolved.origins["/behavior/chat/defaults/reasoning/level"]).toMatchObject({
      profileId: "aurotrone/meta-muse-spark-1-3",
      packIdentity: "aurotrone/built-in",
    });
  });

  it.each([
    [
      { parallelToolCalls: false, textVerbosity: "high" },
      { parallel_tool_calls: false, textVerbosity: "high" },
    ],
    [
      { parallel_tool_calls: false, text_verbosity: "high" },
      { parallel_tool_calls: false, text_verbosity: "high" },
    ],
    [
      { parallelToolCalls: null, textVerbosity: null },
      { parallel_tool_calls: null, textVerbosity: null },
    ],
    [
      { parallelToolCalls: undefined, textVerbosity: undefined },
      { parallelToolCalls: undefined, textVerbosity: undefined },
    ],
  ])("keeps configured own values before run overrides: %o", (params, expected) => {
    const modelProfile = resolveBuiltInModelProfile(context, undefined, policy);
    const config = { agents: { defaults: { params } } };
    expect(
      resolveExtraParams({
        cfg: config,
        provider: "openai",
        modelId: "gpt-5.4",
        modelProfile,
        profilePolicy: policy,
      }),
    ).toEqual(expected);
  });

  it("keeps the pre-override canonical defaults alongside a later alias", () => {
    const modelProfile = resolveBuiltInModelProfile(context, undefined, policy);
    expect(
      resolvePreparedExtraParams({
        cfg: undefined,
        provider: "openai",
        modelId: "gpt-5.4",
        modelProfile,
        profilePolicy: policy,
        providerRuntimeHandle: handle,
        extraParamsOverride: { parallelToolCalls: false, textVerbosity: "high" },
      }),
    ).toEqual({
      parallel_tool_calls: true,
      text_verbosity: "low",
      parallelToolCalls: false,
      textVerbosity: "high",
    });
  });

  it("treats an explicitly deferred profile as absent rather than resolving another", () => {
    expect(
      resolvePreparedExtraParams({
        cfg: undefined,
        provider: "openai",
        modelId: "gpt-5.4",
        modelProfile: undefined,
        profilePolicy: policy,
        providerRuntimeHandle: handle,
      }),
    ).toEqual({});
  });

  it("keeps the original transport profile when native prompt selection has another owner", () => {
    const plan = buildAgentRuntimePlan({
      provider: "openai",
      modelId: "gpt-5.4",
      harnessRuntime: "codex",
      harnessId: "codex",
      modelProfile: undefined,
      providerRuntimeHandle: handle,
    });
    const before = plan.transport.extraParams;
    const nativeProfile = resolveBuiltInModelProfile(
      {
        providerId: "aurotrone_token_sharing",
        canonicalModelId: "gpt-5.4",
        runtime: "codex",
        task: "chat",
      },
      undefined,
      policy,
    );
    plan.prompt.resolveSystemPromptContribution(
      { provider: "openai", modelId: "gpt-5.4", promptMode: "full" },
      {
        modelProfile: nativeProfile,
      },
    );
    expect(plan.modelProfile).toBeUndefined();
    expect(plan.transport.extraParams).toEqual(before);
    expect(before).toMatchObject({ parallel_tool_calls: true, text_verbosity: "low" });
  });
});
