import { readFileSync } from "node:fs";
import {
  parseAgentProfileV2Yaml,
  prepareAgentProfileRegistryV2,
  resolveAgentProfileV2,
} from "agentprofiles";
import { assert, describe, expect, it } from "vitest";
import { resolveCodeModeConfig } from "./code-mode-runtime.js";
import { isRecordedModelFallbackStop } from "./model-fallback-stop.js";
import { prepareAurotroneModelProfiles } from "./model-profile.js";
import { BASE_MODEL_PROFILE_YAML } from "./model-profiles/base.generated.js";
import { resolveBuiltInModelProfile } from "./model-profiles/built-in.js";
import { PLUGIN_MODEL_PROFILE_BINDINGS } from "./model-profiles/plugin-bindings.generated.js";
import { resolveToolSearchConfig } from "./tool-search-config.js";

const baseProfileId = "aurotrone/base";
const selectedContext = {
  runtime: "embedded",
  task: "chat",
  providerId: "synthetic",
  canonicalModelId: "model",
  wireModelId: "scoped/Model-01",
} as const;

function fixtureProfile(
  name: string,
  spec: Record<string, unknown>,
  extra?: Record<string, unknown>,
) {
  return {
    apiVersion: "agentprofiles.io/v2",
    kind: "AgentProfile",
    metadata: { namespace: "aurotrone", name },
    extends: baseProfileId,
    spec,
    ...extra,
  };
}

function toolSearchOwner(toolSearch: Record<string, unknown>) {
  return {
    "aurotrone.ai": {
      schemaVersion: 1,
      embedded: { chat: { defaults: { tools: { toolSearch } } } },
    },
  };
}

function fixtureRegistry(
  profiles: Record<string, unknown>[],
  bindings: Record<string, unknown>[] = [],
) {
  return {
    schemaVersion: 2,
    profiles: [parseAgentProfileV2Yaml(BASE_MODEL_PROFILE_YAML), ...profiles],
    bindings,
  };
}

function prepareFixture(
  profiles: Record<string, unknown>[],
  bindings: Record<string, unknown>[] = [],
) {
  return prepareAurotroneModelProfiles(fixtureRegistry(profiles, bindings), {
    fallbackProfileId: baseProfileId,
    packIdentities: { [baseProfileId]: "fixture-base" },
  });
}

function captureProfileError(resolve: () => unknown): unknown {
  try {
    resolve();
  } catch (error) {
    return error;
  }
  throw new Error("Expected profile selection to fail");
}

describe("Aurotrone model profiles", () => {
  it("uses the authored base pack as the Tool Search defaults", () => {
    expect(BASE_MODEL_PROFILE_YAML).toBe(
      readFileSync(new URL("./model-profiles/base.yml", import.meta.url), "utf8"),
    );
    const { resolved, toolSearch } = resolveBuiltInModelProfile(selectedContext);
    expect(resolved).toMatchObject({
      profileId: baseProfileId,
      context: selectedContext,
      selection: { source: "baseline" },
      requiredOwners: [],
    });
    expect(toolSearch.defaults).toEqual({
      enabled: true,
      mode: "tools",
      searchDefaultLimit: 8,
      maxSearchLimit: 20,
    });
    expect(toolSearch.origins.searchDefaultLimit).toMatchObject({
      kind: "base",
      profileId: baseProfileId,
      inherited: false,
    });
    expect(resolveToolSearchConfig({ tools: { toolSearch: {} } }).enabled).toBe(false);
  });

  it("does not accept compact Tool Search presets on leaves", () => {
    const compactToolSearch = {
      enabled: true,
      mode: "tools",
      searchDefaultLimit: 2,
      maxSearchLimit: 3,
    };
    const child = fixtureProfile("compact", {
      "aurotrone.ai": {
        schemaVersion: 1,
        embedded: { chat: { defaults: { tools: { compactToolSearch } } } },
      },
    });
    expect(() => prepareFixture([child])).toThrow(
      "Invalid aurotrone.ai settings in model profile aurotrone/compact.",
    );
  });

  it("projects Code Mode inheritance and field origins only for embedded chat", () => {
    const codeProfile = (codeMode: Record<string, unknown>) =>
      fixtureProfile("code", {
        "aurotrone.ai": {
          schemaVersion: 1,
          embedded: { chat: { defaults: { tools: { codeMode } } } },
        },
      });
    const resolve = prepareFixture([codeProfile({ timeoutMs: 2345 })]);
    expect(resolve(selectedContext).codeMode.defaults).toEqual(resolveCodeModeConfig());
    const selection = { agent: "aurotrone/code" };
    const { codeMode } = resolve(selectedContext, selection);
    expect(codeMode.defaults).toMatchObject({
      enabled: "auto",
      timeoutMs: 2345,
      maxSearchLimit: 50,
    });
    expect(codeMode.origins).toMatchObject({
      timeoutMs: { kind: "profile", profileId: "aurotrone/code", inherited: false },
      executor: { kind: "base", profileId: baseProfileId, inherited: true },
    });
    expect(Object.isFrozen(codeMode.defaults)).toBe(true);
    expect(Object.isFrozen(codeMode.origins)).toBe(true);
    const native = resolve({ ...selectedContext, runtime: "native-fixture" }, selection);
    expect(native).not.toHaveProperty("codeMode");
    expect(() => prepareFixture([codeProfile({ timeoutMs: 0 })])).toThrow(
      "Invalid aurotrone.ai settings in model profile aurotrone/code.",
    );
  });

  it("binds the authored Opus 5.5 default only to embedded Anthropic chat", () => {
    const profileId = "aurotrone/anthropic-opus-5-5";
    const context = {
      ...selectedContext,
      providerId: "anthropic",
      canonicalModelId: "claude-opus-5-5",
      wireModelId: "claude-opus-5-5",
      classes: ["aurotrone:anthropic-opus-5-5"],
    };
    const { resolved } = resolveBuiltInModelProfile(context);
    expect(resolved.profileId).toBe(profileId);
    expect(resolved.selection.source).toBe("class");
    expect(resolved.ancestry.map(({ profileId: ancestor }) => ancestor)).toEqual([
      baseProfileId,
      profileId,
    ]);
    expect(resolved.common?.behavior?.chat?.defaults?.reasoning).toEqual({ level: "medium" });
    expect(resolved.origins["/behavior/chat/defaults/reasoning/level"]).toMatchObject({
      profileId,
      packIdentity: "aurotrone/built-in",
      inherited: false,
    });
    expect(
      resolveBuiltInModelProfile({ ...context, runtime: "claude-cli" }).resolved.profileId,
    ).toBe(baseProfileId);
    expect(
      resolveBuiltInModelProfile({ ...context, providerId: "amazon-bedrock" }).resolved.profileId,
    ).toBe(baseProfileId);
  });

  it.each([
    {
      modelId: "deepseek-v4-flash",
      profileId: "aurotrone/deepseek-v4-flash",
    },
    {
      modelId: "deepseek-v4-flash-vision-exp",
      profileId: "aurotrone/deepseek-v4-flash-vision-exp",
    },
    {
      modelId: "deepseek-v4-pro",
      profileId: "aurotrone/deepseek-v4-pro",
    },
    {
      modelId: "deepseek-flash",
      profileId: "aurotrone/deepseek-flash",
    },
  ])(
    "binds $modelId only to its direct embedded DeepSeek chat identity",
    ({ modelId, profileId }) => {
      const profile = PLUGIN_MODEL_PROFILE_BINDINGS.find(
        ([resource]) => `${resource.metadata.namespace}/${resource.metadata.name}` === profileId,
      )?.[0];
      assert(profile, `Missing profile ${profileId}`);
      const context = {
        ...selectedContext,
        providerId: "deepseek",
        canonicalModelId: modelId,
        wireModelId: modelId,
      };
      const { resolved } = resolveBuiltInModelProfile(context);
      expect(resolved.profileId).toBe(profileId);
      expect(resolved.selection.source).toBe("model");
      expect(resolved.ancestry.map((entry) => entry.profileId)).toEqual([baseProfileId, profileId]);
      expect(resolved.common?.behavior?.chat?.defaults?.reasoning).toEqual({ level: "high" });
      expect(resolved.origins["/behavior/chat/defaults/reasoning/level"]).toMatchObject({
        profileId,
        packIdentity: "aurotrone/built-in",
        inherited: false,
      });
      for (const other of [
        { providerId: "openrouter" },
        { canonicalModelId: "deepseek-v4-flash-vision" },
        { canonicalModelId: "deepseek-v4.1-flash" },
        { canonicalModelId: "deepseek-chat" },
        { canonicalModelId: "deepseek-reasoner" },
        { canonicalModelId: `${modelId}:preview` },
        { canonicalModelId: `${modelId}-preview` },
        { runtime: "codex" },
      ] as const) {
        expect(resolveBuiltInModelProfile({ ...context, ...other }).resolved.profileId).toBe(
          baseProfileId,
        );
      }
      const portable = prepareAgentProfileRegistryV2({
        schemaVersion: 2,
        profiles: [parseAgentProfileV2Yaml(BASE_MODEL_PROFILE_YAML), profile],
        bindings: [{ selector: { canonicalModelId: modelId }, profileId }],
      });
      for (const sibling of ["deepseek-flash", "deepseek-v4-flash-vision-exp"]) {
        if (modelId === sibling) {
          continue;
        }
        const flash = { ...context, canonicalModelId: sibling };
        expect(
          resolveAgentProfileV2(portable, flash, { fallbackProfileId: baseProfileId }).profileId,
        ).toBe(baseProfileId);
        expect(resolveBuiltInModelProfile(flash).resolved).toMatchObject({
          profileId: `aurotrone/${sibling}`,
          selection: { source: "model" },
        });
      }
      expect(
        resolveAgentProfileV2(
          portable,
          { ...context, task: "transcription" },
          { fallbackProfileId: baseProfileId },
        ).profileId,
      ).toBe(baseProfileId);
    },
  );

  it("selects canonical DeepSeek V4 Pro even with Flash on the wire", () => {
    const { resolved } = resolveBuiltInModelProfile({
      ...selectedContext,
      providerId: "deepseek",
      canonicalModelId: "deepseek-v4-pro",
      wireModelId: "deepseek-v4-flash",
    });
    expect(resolved.profileId).toBe("aurotrone/deepseek-v4-pro");
    expect(resolved.selection.source).toBe("model");
    expect(resolved.origins["/behavior/chat/defaults/reasoning/level"]).toMatchObject({
      profileId: "aurotrone/deepseek-v4-pro",
      packIdentity: "aurotrone/built-in",
      inherited: false,
    });
  });

  it.each([
    { family: "sonnet", level: "high" },
    { family: "haiku", level: "medium" },
  ])(
    "binds $family 5.5 $level to embedded Anthropic chat and inherits Tool Search",
    ({ family, level }) => {
      const profileId = `aurotrone/anthropic-${family}-5-5`;
      const context = {
        ...selectedContext,
        providerId: "anthropic",
        canonicalModelId: `claude-${family}-5-5`,
        wireModelId: `claude-${family}-5-5`,
        classes: [`aurotrone:anthropic-${family}-5-5`],
      };
      const { resolved, toolSearch } = resolveBuiltInModelProfile(context);
      expect(resolved.profileId).toBe(profileId);
      expect(resolved.selection.source).toBe("class");
      expect(resolved.ancestry.map(({ profileId: ancestor }) => ancestor)).toEqual([
        baseProfileId,
        profileId,
      ]);
      expect(resolved.common?.behavior?.chat?.defaults?.reasoning).toEqual({ level });
      expect(resolved.origins["/behavior/chat/defaults/reasoning/level"]).toMatchObject({
        profileId,
        packIdentity: "aurotrone/built-in",
        inherited: false,
      });
      expect(toolSearch.defaults).toMatchObject({
        enabled: true,
        searchDefaultLimit: 8,
        maxSearchLimit: 20,
      });
      expect(toolSearch.origins.searchDefaultLimit).toMatchObject({
        profileId: baseProfileId,
        kind: "base",
        inherited: true,
      });
      for (const other of [
        { ...context, runtime: "claude-cli" },
        { ...context, providerId: "amazon-bedrock" },
        { ...context, classes: [] },
      ]) {
        expect(resolveBuiltInModelProfile(other).resolved.profileId).toBe(baseProfileId);
      }
    },
  );

  it.each([
    "kimi-k2.6",
    "kimi-k2.7-code",
    "kimi-k3",
    "deepseek-v4-pro",
    "deepseek-v4-pro:0813",
    "gemma4",
    "gemma4:31b",
    "glm-5.2",
    "gpt-oss:120b",
    "gpt-oss:20b",
    "minimax-m2.7",
    "minimax-m3",
    "nemotron-3-nano:30b",
    "nemotron-3-super",
    "nemotron-3-ultra",
  ])("limits the %s thinking preference to embedded Ollama Cloud", (modelId) => {
    const context = {
      ...selectedContext,
      providerId: "ollama-cloud",
      canonicalModelId: modelId,
      wireModelId: modelId,
    };
    const { resolved } = resolveBuiltInModelProfile(context);
    expect(resolved.profileId).toBe("aurotrone/ollama-cloud-thinking");
    expect(resolved.common?.behavior?.chat?.defaults?.reasoning?.level).toBe("off");
    expect(resolved.selection.source).toBe("model");
    for (const other of [
      { ...context, providerId: "ollama" },
      { ...context, canonicalModelId: modelId + "-preview" },
      { ...context, canonicalModelId: "mistral-large-3:675b" },
      { ...context, runtime: "native-fixture" },
    ]) {
      expect(resolveBuiltInModelProfile(other).resolved.profileId).toBe(baseProfileId);
    }
  });

  it.each([
    ...["glm-5-turbo", "glm-5v-turbo", "glm-5.1"].map((modelId) => ({
      modelId,
      profileId: "aurotrone/zai-glm-binary",
      level: "off",
    })),
    { modelId: "glm-5.2", profileId: "aurotrone/zai-glm-5-2", level: "off" },
    { modelId: "glm-5.3", profileId: "aurotrone/zai-glm-5-3", level: "max" },
    { modelId: "glm-5.3-flash", profileId: "aurotrone/zai-glm-5-3", level: "max" },
    { modelId: "glm-5.3-flashx", profileId: "aurotrone/zai-glm-5-3", level: "max" },
    { modelId: "glm-5.3-flashx-legal", profileId: "aurotrone/zai-glm-5-3", level: "max" },
    { modelId: "glm-5.4", profileId: "aurotrone/zai-glm-5-4", level: "max" },
  ])(
    "binds the authored $modelId default only to its exact Z.AI model",
    ({ modelId, profileId, level }) => {
      const context = {
        ...selectedContext,
        providerId: "zai",
        canonicalModelId: modelId,
        wireModelId: "proxy/selected-glm",
      };
      const { resolved } = resolveBuiltInModelProfile(context);
      expect(resolved.profileId).toBe(profileId);
      expect(resolved.selection.source).toBe("model");
      expect(resolved.ancestry.map(({ profileId: ancestor }) => ancestor)).toEqual([
        baseProfileId,
        profileId,
      ]);
      expect(resolved.common?.behavior?.chat?.defaults?.reasoning).toEqual({ level });
      expect(resolved.origins["/behavior/chat/defaults/reasoning/level"]).toMatchObject({
        profileId,
        packIdentity: "aurotrone/built-in",
        inherited: false,
      });
      for (const other of [
        {
          ...context,
          canonicalModelId: modelId === "glm-5.3" ? "glm-5.3-flash-next" : `${modelId}-flash`,
        },
        { ...context, canonicalModelId: `${modelId}-preview` },
        { ...context, canonicalModelId: "glm-5.5" },
        { ...context, providerId: "openrouter" },
        { ...context, runtime: "native-fixture" },
      ]) {
        expect(resolveBuiltInModelProfile(other).resolved.profileId).toBe(baseProfileId);
      }
    },
  );

  it("binds only the direct embedded MiniMax M3.1 Flash profile by canonical identity", () => {
    const profileId = "aurotrone/minimax-m31-flash";
    const context = {
      ...selectedContext,
      providerId: "minimax",
      canonicalModelId: "MiniMax-M3.1-Flash",
      wireModelId: "proxy/selected-flash",
    };
    const { resolved, toolSearch } = resolveBuiltInModelProfile(context);
    expect(resolved.profileId).toBe(profileId);
    expect(resolved.selection.source).toBe("model");
    expect(resolved.ancestry.map((ancestor) => ancestor.profileId)).toEqual([
      baseProfileId,
      profileId,
    ]);
    expect(resolved.common?.behavior?.chat?.defaults?.reasoning).toEqual({ level: "max" });
    expect(resolved.origins["/behavior/chat/defaults/reasoning/level"]).toMatchObject({
      profileId,
      packIdentity: "aurotrone/built-in",
      inherited: false,
    });
    expect(toolSearch.defaults).toMatchObject({ searchDefaultLimit: 8, maxSearchLimit: 20 });
    expect(toolSearch.origins.searchDefaultLimit).toMatchObject({
      profileId: baseProfileId,
      inherited: true,
    });
    for (const other of [
      { ...context, providerId: "minimax-portal" },
      { ...context, runtime: "codex" },
      { ...context, canonicalModelId: "MiniMax-M3.1-Flash-Preview" },
      { ...context, canonicalModelId: "MiniMax-M3-preview" },
      { ...context, canonicalModelId: "minimax-m3.1-flash" },
    ]) {
      expect(resolveBuiltInModelProfile(other).resolved.profileId).toBe(baseProfileId);
    }
  });

  it("binds the direct MiniMax M3 even when its wire identity is shared with Flash", () => {
    const { resolved } = resolveBuiltInModelProfile({
      ...selectedContext,
      providerId: "minimax",
      canonicalModelId: "MiniMax-M3",
      wireModelId: "proxy/selected-flash",
    });
    expect(resolved.profileId).toBe("aurotrone/minimax-m3");
    expect(resolved.selection.source).toBe("model");
    expect(resolved.common?.behavior?.chat?.defaults?.reasoning).toEqual({ level: "adaptive" });
    expect(resolved.origins["/behavior/chat/defaults/reasoning/level"]).toMatchObject({
      profileId: "aurotrone/minimax-m3",
      packIdentity: "aurotrone/built-in",
      inherited: false,
    });
  });

  it.each(["flash", "max"])(
    "binds Qwen 3.8 %s separately for direct and Token Plan canonical identities",
    (variant) => {
      const profileId = `aurotrone/qwen-3-8-${variant}`;
      const context = {
        ...selectedContext,
        providerId: "qwen",
        canonicalModelId: `qwen3.8-${variant}`,
        wireModelId: "proxy/selected-qwen",
      };
      const { resolved, toolSearch } = resolveBuiltInModelProfile(context);
      expect(resolved.profileId).toBe(profileId);
      expect(resolved.selection.source).toBe("model");
      expect(resolved.ancestry.map(({ profileId: ancestor }) => ancestor)).toEqual([
        baseProfileId,
        profileId,
      ]);
      expect(resolved.common?.behavior?.chat?.defaults?.reasoning).toEqual({ level: "xhigh" });
      expect(resolved.origins["/behavior/chat/defaults/reasoning/level"]).toMatchObject({
        profileId,
        packIdentity: "aurotrone/built-in",
        inherited: false,
      });
      expect(toolSearch.defaults.searchDefaultLimit).toBe(8);
      expect(toolSearch.origins.searchDefaultLimit).toMatchObject({
        profileId: baseProfileId,
        inherited: true,
      });
      const tokenPlan = { ...context, providerId: "qwen-token-plan" };
      expect(resolveBuiltInModelProfile(tokenPlan).resolved.profileId).toBe(
        `aurotrone/qwen-token-plan-qwen-3-8-${variant}`,
      );
      for (const other of [
        { ...context, canonicalModelId: "qwen4-max-preview" },
        { ...context, canonicalModelId: `qwen3.8-${variant}-preview` },
        { ...context, canonicalModelId: `QWEN3.8-${variant.toUpperCase()}` },
        { ...tokenPlan, canonicalModelId: `qwen3.8-${variant}-preview` },
        { ...tokenPlan, canonicalModelId: `QWEN3.8-${variant.toUpperCase()}` },
        { ...tokenPlan, providerId: "bailian-token-plan" },
        { ...context, providerId: "modelstudio" },
        { ...context, runtime: "codex" },
      ]) {
        expect(resolveBuiltInModelProfile(other).resolved.profileId).toBe(baseProfileId);
      }
    },
  );

  it("keeps direct Qwen4 Max and Token Plan high on distinct embedded leaves", () => {
    const profileId = "aurotrone/qwen-4-max";
    const context = {
      ...selectedContext,
      providerId: "qwen",
      canonicalModelId: "qwen4-max",
      wireModelId: "proxy/selected-qwen4",
    };
    const { resolved, toolSearch } = resolveBuiltInModelProfile(context);
    expect(resolved.profileId).toBe(profileId);
    expect(resolved.ancestry.map(({ profileId: ancestor }) => ancestor)).toEqual([
      baseProfileId,
      profileId,
    ]);
    expect(resolved.common?.behavior?.chat?.defaults?.reasoning).toEqual({ level: "high" });
    expect(resolved.origins["/behavior/chat/defaults/reasoning/level"]).toMatchObject({
      profileId,
      packIdentity: "aurotrone/built-in",
      inherited: false,
    });
    expect(toolSearch.defaults.searchDefaultLimit).toBe(8);
    expect(toolSearch.origins.searchDefaultLimit).toMatchObject({
      profileId: baseProfileId,
      inherited: true,
    });
    const tokenPlan = resolveBuiltInModelProfile({
      ...context,
      providerId: "qwen-token-plan",
    }).resolved;
    expect(tokenPlan.profileId).toBe("aurotrone/qwen-token-plan-qwen-4-max");
    expect(tokenPlan.selection.source).toBe("model");
    expect(tokenPlan.common?.behavior?.chat?.defaults?.reasoning).toEqual({ level: "high" });
    expect(tokenPlan.origins["/behavior/chat/defaults/reasoning/level"]).toMatchObject({
      profileId: tokenPlan.profileId,
      inherited: false,
    });
    for (const other of [
      { ...context, canonicalModelId: "qwen4-max-preview" },
      { ...context, canonicalModelId: "QWEN4-MAX" },
      { ...context, providerId: "bailian-token-plan" },
      { ...context, providerId: "modelstudio" },
      { ...context, runtime: "codex" },
    ]) {
      expect(resolveBuiltInModelProfile(other).resolved.profileId).toBe(baseProfileId);
    }
    for (const variant of ["flash", "max"]) {
      const sibling = resolveBuiltInModelProfile({
        ...context,
        canonicalModelId: `qwen3.8-${variant}`,
      }).resolved;
      expect(sibling.profileId).toBe(`aurotrone/qwen-3-8-${variant}`);
      expect(sibling.common?.behavior?.chat?.defaults?.reasoning).toEqual({ level: "xhigh" });
    }
  });

  it("keeps explicit agent precedence and inherits untouched owner defaults with base origin", () => {
    const leaf = fixtureProfile("leaf", toolSearchOwner({ searchDefaultLimit: 3 }), {
      appliesTo: { modelIds: [{ prefix: "scoped/Model-" }] },
    });
    const other = fixtureProfile("other", toolSearchOwner({ maxSearchLimit: 6 }));
    const resolve = prepareFixture(
      [leaf, other],
      [{ profileId: "aurotrone/leaf", selector: { canonicalModelId: "model" } }],
    );
    const { resolved, toolSearch } = resolve(selectedContext, {
      agent: "aurotrone/leaf",
      defaults: "aurotrone/other",
    });
    expect(resolved.selection.source).toBe("agent-explicit");
    expect(toolSearch.defaults).toMatchObject({ searchDefaultLimit: 3, maxSearchLimit: 20 });
    expect(toolSearch.origins.searchDefaultLimit).toMatchObject({
      profileId: "aurotrone/leaf",
      kind: "profile",
      inherited: false,
    });
    expect(toolSearch.origins.maxSearchLimit).toMatchObject({
      profileId: baseProfileId,
      kind: "base",
      inherited: true,
      packIdentity: "fixture-base",
    });
    expect(
      resolve(selectedContext, { agent: "auto", defaults: "aurotrone/other" }).resolved,
    ).toMatchObject({ profileId: "aurotrone/leaf", selection: { source: "model" } });
    expect(resolve({ ...selectedContext, wireModelId: "scoped/model-01" }).resolved.profileId).toBe(
      baseProfileId,
    );
  });

  it("keeps one inherited chat prompt usable across embedded, native, and foreign consumers", () => {
    const profileId = "aurotrone/shared-prompt";
    const prompt = { instructions: { text: "Portable fixture guidance." } };
    const leaf = fixtureProfile("shared-prompt", { common: { behavior: { chat: { prompt } } } });
    const resolve = prepareFixture([leaf]);
    const embedded = resolve(selectedContext, { agent: profileId });
    expect(embedded.resolved.common?.behavior?.chat?.prompt).toEqual(prompt);
    expect(embedded.toolSearch.defaults).toMatchObject({
      searchDefaultLimit: 8,
      maxSearchLimit: 20,
    });
    expect(embedded.toolSearch.origins.searchDefaultLimit).toMatchObject({
      profileId: baseProfileId,
      kind: "base",
      inherited: true,
    });
    const native = resolve({ ...selectedContext, runtime: "native-fixture" }, { agent: profileId });
    expect(native.resolved.common?.behavior?.chat?.prompt).toEqual(prompt);
    expect(native).not.toHaveProperty("toolSearch");

    const foreign = resolveAgentProfileV2(
      prepareAgentProfileRegistryV2(fixtureRegistry([leaf])),
      { ...selectedContext, runtime: "foreign" },
      { fallbackProfileId: baseProfileId, explicit: { profileId, source: "agent-explicit" } },
    );
    expect(foreign.common?.behavior?.chat?.prompt).toEqual(prompt);
    expect(foreign.ancestry.map(({ profileId: ancestorProfileId }) => ancestorProfileId)).toEqual([
      baseProfileId,
      profileId,
    ]);
    expect(foreign.requiredOwners).toEqual([]);
    expect(foreign.ownerSections).toMatchObject([
      { profileId: baseProfileId, namespace: "aurotrone.ai", value: { schemaVersion: 1 } },
    ]);
  });

  it.each([
    { task: "decision", behavior: { decision: { reasoning: "off" } } },
    { task: "speech-synthesis", behavior: { synthesis: { voice: "fixture" } } },
    { task: "transcription", behavior: { transcription: { mode: "batch", language: "en" } } },
    { task: "realtime", behavior: { realtime: { mode: "conversation", voice: "fixture" } } },
  ] as const)(
    "lets a $task profile inherit the base through the canonical resolver",
    ({ task, behavior }) => {
      const profileId = "aurotrone/portable-task";
      const leaf = fixtureProfile(
        "portable-task",
        { common: { behavior } },
        {
          appliesTo: { tasks: [task] },
        },
      );
      const resolved = resolveAgentProfileV2(
        prepareAgentProfileRegistryV2(fixtureRegistry([leaf])),
        { runtime: "foreign", task },
        { fallbackProfileId: baseProfileId, explicit: { profileId, source: "agent-explicit" } },
      );
      expect(
        resolved.ancestry.map(({ profileId: ancestorProfileId }) => ancestorProfileId),
      ).toEqual([baseProfileId, profileId]);
      expect(resolved.common?.behavior).toEqual(behavior);
      expect(resolved.requiredOwners).toEqual([]);
    },
  );

  it("rejects an invalid optional Aurotrone owner section at preparation", () => {
    expect(() =>
      prepareFixture([fixtureProfile("typo", toolSearchOwner({ maxSearch: 2 }))]),
    ).toThrow("Invalid aurotrone.ai settings in model profile aurotrone/typo.");
  });

  it("reports an unmet selected owner requirement without selecting the base", () => {
    const leaf = fixtureProfile(
      "unavailable",
      { "external.example": { schemaVersion: 1 } },
      { requiredOwners: [{ namespace: "external.example", schemaVersion: 1 }] },
    );
    const resolve = prepareFixture(
      [leaf],
      [{ profileId: "aurotrone/unavailable", selector: { canonicalModelId: "model" } }],
    );
    const error = captureProfileError(() => resolve(selectedContext));
    expect(error).toBeInstanceOf(Error);
    expect(error).toMatchObject({
      message:
        "Model profile aurotrone/unavailable requires unsupported owner external.example schema version 1.",
    });
    expect(isRecordedModelFallbackStop(error)).toBe(true);
  });

  it("keeps an ancestor's explicit owner requirement mandatory for native chat", () => {
    const requiredOwners = [{ namespace: "aurotrone.ai", schemaVersion: 1 }];
    const parent = fixtureProfile("embedded-required", toolSearchOwner({ searchDefaultLimit: 4 }), {
      requiredOwners,
    });
    const leaf = fixtureProfile("required-leaf", {}, { extends: "aurotrone/embedded-required" });
    const resolve = prepareFixture([parent, leaf]);
    const embedded = resolve(selectedContext, { agent: "aurotrone/required-leaf" });
    expect(embedded.resolved.requiredOwners).toEqual(requiredOwners);
    expect(embedded.toolSearch.defaults.searchDefaultLimit).toBe(4);
    expect(() =>
      resolve(
        { ...selectedContext, runtime: "native-fixture" },
        { agent: "aurotrone/required-leaf" },
      ),
    ).toThrow(
      "Model profile aurotrone/required-leaf requires unsupported owner aurotrone.ai schema version 1.",
    );
  });

  it.each(["embedded", "native-fixture"])("checks portable chat requirements for %s", (runtime) => {
    const leaf = fixtureProfile("needs-capability", {
      common: { behavior: { chat: { requirements: { capabilities: ["tool-calls"] } } } },
    });
    const resolve = prepareFixture(
      [leaf],
      [{ profileId: "aurotrone/needs-capability", selector: { canonicalModelId: "model" } }],
    );
    const error = captureProfileError(() => resolve({ ...selectedContext, runtime }));
    expect(error).toBeInstanceOf(Error);
    expect(error).toMatchObject({
      message:
        "The selected route does not satisfy model profile aurotrone/needs-capability requirements.",
    });
    expect(isRecordedModelFallbackStop(error)).toBe(true);
    const supportedCapabilities = new Set(["tool-calls"]);
    expect(
      resolve(
        { ...selectedContext, runtime },
        {
          supportsRequirements: ({ capabilities }) =>
            capabilities?.every((capability) => supportedCapabilities.has(capability)) === true,
        },
      ).resolved.profileId,
    ).toBe("aurotrone/needs-capability");
  });
});
