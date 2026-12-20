import { createOpenAIResponsesTransportStreamFn } from "@aurotrone/ai/transports";
import { clearLiveCatalogCacheForTests } from "aurotrone/plugin-sdk/provider-catalog-live-runtime";
import { afterEach, assert, beforeEach, expect, it, vi } from "vitest";
import aurorouter from "../../extensions/aurorouter/index.js";
import { sseResponse } from "../../packages/ai/src/transports/openai-responses-prompt-observer.test-support.js";
import { completedResponse } from "../../packages/ai/src/transports/openai-stream-cases.test-support.js";
import {
  createEmptyAgentDiscoveryStores,
  resolveModelAsync,
} from "../../src/agents/embedded-agent-runner/model.js";
import type { ProviderRuntimeHooks } from "../../src/agents/embedded-agent-runner/model.provider-hooks.js";
import type { AurotroneConfig } from "../../src/config/types.aurotrone.js";
import { createAurotroneTestState } from "../../src/test-utils/aurotrone-test-state.js";
import { registerSingleProviderPlugin } from "../../src/test-utils/plugin-registration.js";

const auth = vi.hoisted(() => ({ resolveApiKeyForProvider: vi.fn() }));
vi.mock("aurotrone/plugin-sdk/provider-auth-runtime", () => auth);

let state: Awaited<ReturnType<typeof createAurotroneTestState>>;

beforeEach(async () => {
  state = await createAurotroneTestState({ label: "aurorouter-responses" });
  clearLiveCatalogCacheForTests();
  auth.resolveApiKeyForProvider.mockReset();
  auth.resolveApiKeyForProvider.mockResolvedValue({ apiKey: "synthetic-catalog-key" });
});

afterEach(async () => {
  vi.unstubAllGlobals();
  clearLiveCatalogCacheForTests();
  await state.cleanup();
});

it.each([
  { efforts: ["low", "high"], reasoning: true, role: "developer" },
  { efforts: undefined, reasoning: false, role: "system" },
])(
  "AuroRouter dispatch uses $role for a discovered reasoning=$reasoning model",
  async ({ efforts, reasoning, role }) => {
    const baseUrl = "https://broker.example.test/private";
    const config: AurotroneConfig = {
      models: {
        providers: { aurorouter: { baseUrl, agentRuntime: { id: "aurotrone" }, models: [] } },
      },
    };
    const requests: Record<string, unknown>[] = [];
    const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const request = new Request(input, init);
      const url = request.url;
      if (url === `${baseUrl}/v1/catalog`) {
        expect(request.headers.get("authorization")).toBe("Bearer synthetic-catalog-key");
        const model = {
          id: "synthetic-opaque",
          displayName: "Synthetic name",
          upstream: "synthetic-opaque",
          capabilities: ["llm.responses"],
          ...(efforts ? { supportedReasoningEfforts: efforts } : {}),
        };
        const catalogProvider = {
          id: "private",
          openaiCompatible: true,
          nativeBaseUrl: "/v1/native/private",
          routes: [],
          models: [model],
        };
        return Response.json({ providers: [catalogProvider] });
      }
      expect(url).toBe(`${baseUrl}/v1/responses`);
      requests.push(await request.json());
      return sseResponse([completedResponse("resp_synthetic", [])]);
    });
    vi.stubGlobal("fetch", fetchMock);
    const provider = await registerSingleProviderPlugin(aurorouter);
    const runtimeHooks: ProviderRuntimeHooks = {
      prepareProviderDynamicModel: async ({ context }) =>
        await provider.prepareDynamicModel?.(context),
      runProviderDynamicModel: ({ context }) => provider.resolveDynamicModel?.(context),
      shouldPreferProviderRuntimeResolvedModel: ({ context }) =>
        provider.preferRuntimeResolvedModel?.(context) ?? false,
      normalizeProviderResolvedModelWithPlugin: ({ context }) =>
        provider.normalizeResolvedModel?.(context),
      buildProviderUnknownModelHintWithPlugin: () => undefined,
      normalizeProviderTransportWithPlugin: () => undefined,
    };
    const resolved = await resolveModelAsync(
      "aurorouter",
      "synthetic-opaque",
      state.agentDir(),
      config,
      {
        ...createEmptyAgentDiscoveryStores(),
        workspaceDir: state.workspaceDir,
        authProfileId: "aurorouter:synthetic",
        authProfileMode: "api_key",
        runtimeHooks,
        skipAgentDiscovery: true,
      },
    );
    expect(resolved.error).toBeUndefined();
    expect(resolved.model).toMatchObject({
      id: "synthetic-opaque",
      name: "Synthetic name",
      api: "openai-responses",
      reasoning,
    });
    expect(auth.resolveApiKeyForProvider).toHaveBeenCalledWith(
      expect.objectContaining({ profileId: "aurorouter:synthetic", lockedProfile: true }),
    );
    assert(resolved.model, "discovered model missing");
    const stream = provider.wrapStreamFn?.({
      config,
      provider: "aurorouter",
      modelId: resolved.model.id,
      streamFn: createOpenAIResponsesTransportStreamFn(),
    });
    assert(stream, "provider stream missing");
    const responseStream = await stream(
      resolved.model,
      {
        systemPrompt: "Synthetic instructions",
        messages: [{ role: "user", content: "Hello", timestamp: 1 }],
      },
      { apiKey: "synthetic-catalog-key" },
    );
    const result = await responseStream.result();
    expect(result.stopReason).not.toBe("error");
    expect(requests).toMatchObject([
      {
        model: "synthetic-opaque",
        input: [
          {
            type: "message",
            role,
            content: [{ type: "input_text", text: "Synthetic instructions" }],
          },
          { type: "message", role: "user" },
        ],
      },
    ]);
  },
);
