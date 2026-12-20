import { expect, it, vi } from "vitest";
import { createModelAliasMetadata } from "../agents/embedded-agent-runner/model-alias-metadata.test-support.js";
import { createEmptyPreparedModelRuntimeFixture } from "../agents/embedded-agent-runner/model.fixture.test-support.js";
import { createEmptyAgentDiscoveryStores } from "../agents/embedded-agent-runner/model.js";
import { createPreparedConfiguredRuntimeModelLookup } from "../agents/embedded-agent-runner/model.static-id.js";
import type { PreparedModelRuntimeSnapshot } from "../agents/prepared-model-runtime.js";
import { makeProviderModelFixture } from "../agents/test-helpers/provider-model-fixture.js";
import type { AurotroneConfig } from "../config/types.aurotrone.js";
import { createEmptyPluginRegistry } from "../plugins/registry-empty.js";
import { withPluginRuntimeGenerationScope } from "../plugins/runtime/generation-scope.js";
import { withAurotroneTestState } from "../test-utils/aurotrone-test-state.js";
import { resolveImageRuntime } from "./image-model-runtime.js";

const provider = "image-selected-model";
const baseUrl = "https://image-selected-model.example/v1";
const modelRoute = { provider, baseUrl, api: "openai-completions" as const };
const metadata = createModelAliasMetadata.bind(undefined, provider);

it("uses supplied alias metadata exactly once despite conflicting ambient hooks", async () => {
  await withAurotroneTestState({ label: "image-selected-model" }, async (state) => {
    const cfg: AurotroneConfig = {
      agents: { defaults: { workspace: state.workspaceDir } },
      models: {
        providers: {
          [provider]: { baseUrl, apiKey: "synthetic-fixture", models: [] },
        },
      },
    };
    await state.writeConfig(cfg);
    const metadataSnapshot = metadata({ entry: "middle", middle: "final", hooked: "wrong" });
    const normalizeModelId = vi.fn(({ modelId }: { modelId: string }) =>
      modelId === "middle" ? "hooked" : modelId,
    );
    const pluginRegistry = createEmptyPluginRegistry();
    pluginRegistry.providers.push({
      pluginId: provider,
      source: "synthetic-image-provider",
      provider: { id: provider, label: provider, auth: [], normalizeModelId },
    });
    const stores = createEmptyAgentDiscoveryStores();
    const rows = ["final", "middle", "plain", "hooked", "wrong"].map((id) =>
      Object.assign(makeProviderModelFixture({ ...modelRoute, id, input: ["text", "image"] }), {
        contextWindow: 16_000,
      }),
    );
    stores.modelRegistry.registerProvider(provider, { api: modelRoute.api, baseUrl, models: rows });
    const configuredRuntimeModels = rows.map((model) => ({ provider, modelId: model.id, model }));
    const snapshot: PreparedModelRuntimeSnapshot = {
      ...createEmptyPreparedModelRuntimeFixture({
        agentDir: state.agentDir(),
        config: cfg,
        metadataSnapshot,
        createStores: () => stores,
      }),
      workspaceDir: state.workspaceDir,
      pluginRegistry,
      configuredRuntimeModels,
      findConfiguredRuntimeModel: createPreparedConfiguredRuntimeModelLookup(
        configuredRuntimeModels,
        metadataSnapshot,
      ),
    };
    await using resources = new AsyncDisposableStack();
    const runtime = await withPluginRuntimeGenerationScope(
      { metadataSnapshot: metadata({ entry: "wrong" }), pluginRegistry },
      () =>
        resolveImageRuntime(
          {
            cfg,
            agentDir: state.agentDir(),
            provider,
            model: "entry",
            authStore: { version: 1, profiles: {} },
            preparedModelRuntime: snapshot,
          },
          (lease) => resources.use(lease),
        ),
    );
    expect(runtime.model).toMatchObject({ ...modelRoute, id: "hooked" });
    expect(normalizeModelId).toHaveBeenCalledExactlyOnceWith({ provider, modelId: "middle" });
  });
});
