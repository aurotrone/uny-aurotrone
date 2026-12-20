import path from "node:path";
import { afterEach, expect, it } from "vitest";
import {
  resetDecisionTestRuntime,
  activateDecisionRegistry,
  decisionOptions,
  prepareDecisionRuntime,
} from "../agents/decision-inference.test-support.js";
import type { AurotroneConfig } from "../config/types.aurotrone.js";
import { listDecisionModels } from "../gateway/server-methods/models-list-capabilities.js";
import { withServer } from "../plugin-sdk/test-helpers/http-test-server.js";
import { getPluginInstance } from "../plugins/plugin-instance-scope.js";
import { withAurotroneTestState } from "../test-utils/aurotrone-test-state.js";
import { prepareDecisionProviderReload } from "./provider-reload.js";
import { evaluateDecisionV2InRegistry } from "./runtime.js";
import type { DecisionBatchV2 } from "./types-v2.js";

const batch: DecisionBatchV2 = {
  state: { type: "text", text: "A damaged parcel" },
  questions: { damaged: { type: "boolean", instructions: "Is it damaged?" } },
};
const catalog = {
  providers: [
    {
      id: "openai",
      nativeBaseUrl: "/v1/native/openai",
      routes: [{ path: "/v1/decisions", requestFormat: "openai.decisions", methods: ["POST"] }],
      models: [
        { id: "openai/gpt-6-luna", upstream: "gpt-6-luna", capabilities: ["llm.decisions"] },
      ],
    },
  ],
};
const nativeResult = {
  model: "gpt-6-luna",
  answers: [{ name: "damaged", type: "predicate", probability: 0.9 }],
  usage: { input_tokens: 12, output_tokens: 0 },
};
function routerConfig(origin: string, root: string, selector: string) {
  return {
    agents: {
      defaults: {
        workspace: path.join(root, "workspace"),
        decisionModel: selector === "default" ? "aurorouter/openai/gpt-6-luna" : "",
      },
      entries: {
        main: selector === "per-agent" ? { decisionModel: "aurorouter/openai/gpt-6-luna" } : {},
        quiet: { decisionModel: "" },
      },
    },
    models: {
      providers: {
        aurorouter: {
          baseUrl: origin,
          apiKey: "synthetic-router-only",
          api: "openai-responses",
          request: { allowPrivateNetwork: true },
          models: [
            {
              id: "openai/gpt-6-luna",
              name: "Fixture Luna",
              reasoning: false,
              input: ["text", "image"],
              cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
              maxTokens: 2048,
            },
          ],
        },
      },
    },
    plugins: { allow: ["aurorouter"], slots: { memory: "none" } },
  } satisfies AurotroneConfig;
}
afterEach(() => resetDecisionTestRuntime());

it.each(["default", "per-agent"])(
  "evaluates the %s selector through the registered AuroRouter owner and prepared native HTTP route",
  async (selector) =>
    withAurotroneTestState(
      {
        env: {
          AUROTRONE_BUNDLED_PLUGINS_DIR: path.resolve("extensions"),
          AUROTRONE_DISABLE_BUNDLED_PLUGINS: undefined,
          OPENAI_API_KEY: "synthetic-must-not-be-used",
          HTTP_PROXY: undefined,
          HTTPS_PROXY: undefined,
          ALL_PROXY: undefined,
          http_proxy: undefined,
          https_proxy: undefined,
          all_proxy: undefined,
        },
      },
      async (state) => {
        const requests: Array<{ path?: string; auth?: string; body: unknown }> = [];
        await withServer(
          (request, response) => {
            const chunks: Buffer[] = [];
            request.on("data", (chunk: Buffer) => chunks.push(chunk));
            request.on("end", () => {
              requests.push({
                path: request.url,
                auth: request.headers.authorization,
                body: chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : undefined,
              });
              response.setHeader("content-type", "application/json");
              response.end(JSON.stringify(request.url === "/v1/catalog" ? catalog : nativeResult));
            });
          },
          async (origin) => {
            const config = routerConfig(origin, state.root, selector);
            const registry = await activateDecisionRegistry(config, {
              onlyPluginIds: ["aurorouter"],
              pluginSdkResolution: "src",
              preferBuiltPluginArtifacts: false,
              cache: false,
            });
            const evaluate = (agentId = "main") =>
              evaluateDecisionV2InRegistry(batch, decisionOptions({ agentId }), registry, config);
            try {
              const instance = getPluginInstance(registry.decisionProviders[0]!.host.record)!;
              instance.loadModule("aurotrone/plugin-sdk/agent-harness-runtime");
              await import("../agents/decision-inference.js");
              await using prepared = await prepareDecisionRuntime(
                config,
                "aurorouter",
                "openai/gpt-6-luna",
                "main",
              );
              const outcome = await evaluate();
              expect(
                listDecisionModels({
                  config,
                  snapshot: prepared.snapshot.metadataSnapshot,
                  catalog: prepared.snapshot.modelCatalog.entries,
                }),
              ).toContainEqual(
                expect.objectContaining({
                  provider: "aurorouter",
                  id: "openai/gpt-6-luna",
                  pluginId: "aurorouter",
                }),
              );
              expect(
                outcome,
                outcome.status === "unavailable"
                  ? `Decision unavailable: ${outcome.reason}`
                  : undefined,
              ).toMatchObject({
                status: "ok",
                result: {
                  model: "gpt-6-luna",
                  answers: {
                    damaged: { type: "boolean", probabilityTrue: 0.9 },
                  },
                  usage: { inputTokens: 12, outputTokens: 0 },
                },
                provenance: { providerId: "aurorouter" },
              });
              expect(requests).toContainEqual({
                path: "/v1/native/openai/v1/decisions",
                auth: "Bearer synthetic-router-only",
                body: {
                  model: "gpt-6-luna",
                  input: "A damaged parcel",
                  questions: [
                    { name: "damaged", type: "predicate", instructions: "Is it damaged?" },
                  ],
                },
              });
              expect(
                registry.decisionProviders.map((entry) => entry.host.inspect(config)),
              ).toContainEqual(
                expect.objectContaining({ providerId: "aurorouter", activeRequests: 0 }),
              );
              const beforeDisabled = requests.length;
              expect(await evaluate("quiet")).toMatchObject({
                status: "unavailable",
                reason: "disabled",
              });
              expect(requests).toHaveLength(beforeDisabled);
            } finally {
              prepareDecisionProviderReload(registry, new Set(["aurorouter"]));
              for (const record of registry.plugins) {
                await getPluginInstance(record)?.dispose();
              }
            }
          },
        );
      },
    ),
);
