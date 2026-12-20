import { loadBundledEntryExportSync } from "aurotrone/plugin-sdk/channel-entry-contract";
import { withTrustedEnvProxyGuardedFetchMode } from "aurotrone/plugin-sdk/fetch-runtime";
import type {
  ProviderDefaultThinkingPolicyContext,
  ProviderResolveDynamicModelContext,
  ProviderThinkingProfile,
  AnyAgentTool,
  ProviderNormalizeToolSchemasContext,
  ProviderToolSchemaDiagnostic,
  ProviderWrapStreamFnContext,
} from "aurotrone/plugin-sdk/plugin-entry";
import { defineSingleProviderPluginEntry } from "aurotrone/plugin-sdk/provider-entry";
import { buildProviderReplayFamilyHooks } from "aurotrone/plugin-sdk/provider-model-shared";
import {
  buildProviderToolCompatFamilyHooks,
  findUnsupportedSchemaKeywords,
  SCHEMA_MAP_KEYS,
  SCHEMA_NESTED_KEYS,
} from "aurotrone/plugin-sdk/provider-tools";
import { readResponseWithLimit } from "aurotrone/plugin-sdk/response-limit-runtime";
import {
  fetchWithSsrFGuard,
  ssrfPolicyFromHttpBaseUrlAllowedHostname,
} from "aurotrone/plugin-sdk/ssrf-runtime";
import { asOptionalRecord as readRecord } from "aurotrone/plugin-sdk/string-coerce-runtime";
import { aurorouterMediaUnderstandingProvider } from "./audio-transcription.js";
import { normalizeAuroRouterApiBaseUrl, normalizeAuroRouterRootUrl } from "./base-url.js";
import type { createAuroRouterConverseStream } from "./converse-stream.js";
import { buildAuroRouterDecisionProvider } from "./decision-provider.js";
import { aurorouterEmbeddingProvider } from "./embedding-provider.js";
import { buildAuroRouterImageGenerationProvider } from "./image-generation-provider.js";
import { listAuroRouterImageModelCatalog } from "./image-model-catalog.js";
import manifest from "./aurotrone.plugin.json" with { type: "json" };
import { parseAuroRouterPool, type AuroRouterPoolResult } from "./pool.js";
import {
  buildAuroRouterProviderConfig,
  AuroRouterCatalogRefusal,
  AUROROUTER_MODEL_NOT_OFFERED_CODE,
  AUROROUTER_POOL_UNAVAILABLE_CODE,
  decisionCapabilities,
  AUROROUTER_REASONING_EFFORT_LEVELS,
  normalizeAuroRouterReasoningEfforts,
  normalizeAuroRouterResolvedModel,
} from "./provider-catalog.js";
import {
  resolveFastModeSupport,
  resolveNativeWebSearch,
  resolveServiceTiers,
} from "./provider-policy-api.js";
import { buildAuroRouterSpeechProvider } from "./speech-provider.js";
import type { resolveOpenCodeProxyTurnState, wrapAuroRouterStream } from "./stream-runtime.js";
import { fetchAuroRouterUsage } from "./usage.js";
import { createAuroRouterWebSearchProvider } from "./web-search-provider.js";

const PERPLEXITY_UNSUPPORTED_SCHEMA_KEYWORDS = new Set([
  "patternProperties",
  "additionalProperties",
]);

function wrapAuroRouterProviderStream(ctx: ProviderWrapStreamFnContext) {
  if (!ctx.streamFn) {
    return undefined;
  }
  return loadBundledEntryExportSync<typeof wrapAuroRouterStream>(import.meta.url, {
    specifier: "./stream-runtime.js",
    exportName: "wrapAuroRouterStream",
  })(ctx, ctx.streamFn);
}

function isObjectType(type: unknown): boolean {
  return type === "object" || (Array.isArray(type) && type.includes("object"));
}

function normalizeSchemaMap(value: unknown): unknown {
  const record = readRecord(value);
  if (!record) {
    return value;
  }
  return Object.fromEntries(
    Object.entries(record).map(([key, schema]) => [key, normalizePerplexitySchema(schema)]),
  );
}

function normalizePerplexitySchema(value: object): object;
function normalizePerplexitySchema(value: unknown): unknown;
function normalizePerplexitySchema(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(normalizePerplexitySchema);
  }
  const record = readRecord(value);
  if (!record) {
    return value;
  }
  const normalized: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(record)) {
    if (PERPLEXITY_UNSUPPORTED_SCHEMA_KEYWORDS.has(key)) {
      continue;
    }
    normalized[key] = SCHEMA_MAP_KEYS.has(key)
      ? normalizeSchemaMap(child)
      : SCHEMA_NESTED_KEYS.has(key)
        ? normalizePerplexitySchema(child)
        : child;
  }
  if (isObjectType(normalized.type) && !("properties" in normalized)) {
    normalized.properties = {};
  }
  return normalized;
}

function findObjectSchemasMissingProperties(schema: unknown, path: string): string[] {
  if (Array.isArray(schema)) {
    return schema.flatMap((child, index) =>
      findObjectSchemasMissingProperties(child, `${path}[${index}]`),
    );
  }
  const record = readRecord(schema);
  if (!record) {
    return [];
  }
  const violations =
    isObjectType(record.type) && !("properties" in record) ? [`${path}.properties`] : [];
  for (const [key, child] of Object.entries(record)) {
    if (PERPLEXITY_UNSUPPORTED_SCHEMA_KEYWORDS.has(key)) {
      continue;
    }
    if (SCHEMA_MAP_KEYS.has(key)) {
      const schemas = readRecord(child);
      if (schemas) {
        for (const [name, nestedSchema] of Object.entries(schemas)) {
          violations.push(
            ...findObjectSchemasMissingProperties(nestedSchema, `${path}.${key}.${name}`),
          );
        }
      }
      continue;
    }
    if (SCHEMA_NESTED_KEYS.has(key)) {
      violations.push(...findObjectSchemasMissingProperties(child, `${path}.${key}`));
    }
  }
  return violations;
}

const TIMEOUT_MS = 10_000;
const MAX_BYTES = 1024 * 1024;
const unavailable = (): AuroRouterPoolResult => ({
  status: "unavailable",
  message: "Couldn’t load AuroRouter pool status. Select Refresh to try again.",
});
const unsupported = (): AuroRouterPoolResult => ({
  status: "unsupported",
  message: "This AuroRouter deployment doesn’t provide pool status.",
});

async function readJson(response: Response): Promise<unknown> {
  const bytes = await readResponseWithLimit(response, MAX_BYTES, { chunkTimeoutMs: TIMEOUT_MS });
  return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
}

const PROVIDER_ID = "aurorouter";
const ENV_VAR = "AUROROUTER_API_KEY";

const mistralReplay = buildProviderReplayFamilyHooks({ family: "mistral" });
const openAiReplay = buildProviderReplayFamilyHooks({
  family: "openai-compatible",
  dropReasoningFromHistory: false,
});
const anthropicReplay = buildProviderReplayFamilyHooks({
  family: "native-anthropic-by-model",
});
const googleReplay = buildProviderReplayFamilyHooks({ family: "google-gemini" });
const openAiTools = buildProviderToolCompatFamilyHooks("openai");
const deepSeekTools = buildProviderToolCompatFamilyHooks("deepseek");
const geminiTools = buildProviderToolCompatFamilyHooks("gemini");
const perplexityTools = {
  normalizeToolSchemas(ctx: ProviderNormalizeToolSchemasContext): AnyAgentTool[] {
    return ctx.tools.map((tool) => {
      if (!tool.parameters || typeof tool.parameters !== "object") {
        return tool;
      }
      return {
        ...tool,
        parameters: normalizePerplexitySchema(tool.parameters),
      };
    });
  },
  inspectToolSchemas(ctx: ProviderNormalizeToolSchemasContext): ProviderToolSchemaDiagnostic[] {
    return ctx.tools.flatMap((tool, toolIndex) => {
      const path = `${tool.name}.parameters`;
      const violations = [
        ...findUnsupportedSchemaKeywords(
          tool.parameters,
          path,
          PERPLEXITY_UNSUPPORTED_SCHEMA_KEYWORDS,
        ),
        ...findObjectSchemasMissingProperties(tool.parameters, path),
      ];
      return violations.length > 0 ? [{ toolName: tool.name, toolIndex, violations }] : [];
    });
  },
};

function resolveAuroRouterThinkingProfile(
  ctx: ProviderDefaultThinkingPolicyContext,
): ProviderThinkingProfile | undefined {
  const efforts = normalizeAuroRouterReasoningEfforts(ctx.compat?.supportedReasoningEfforts);
  if (!efforts) {
    return undefined;
  }
  const supported = new Set(efforts);
  const levels: Array<ProviderThinkingProfile["levels"][number]> =
    AUROROUTER_REASONING_EFFORT_LEVELS.filter(([effort]) => supported.has(effort)).map(
      ([, id]) => ({ id }),
    );
  const runtime = ctx.agentRuntime?.trim().toLowerCase();
  if (
    levels.some((level) => level.id === "max") &&
    (runtime === "aurotrone" || runtime === "auto")
  ) {
    levels.push({ id: "ultra" });
  }
  return { levels };
}

function configuredBaseUrl(
  config: ProviderResolveDynamicModelContext["config"],
): string | undefined {
  return config?.models?.providers?.[PROVIDER_ID]?.baseUrl;
}

function resolveToolFamily(modelId: string) {
  const normalized = modelId.toLowerCase();
  if (normalized.startsWith("deepseek/")) {
    return deepSeekTools;
  }
  if (normalized.startsWith("google/")) {
    return geminiTools;
  }
  if (normalized.startsWith("perplexity/")) {
    return perplexityTools;
  }
  return openAiTools;
}

export default defineSingleProviderPluginEntry({
  id: PROVIDER_ID,
  name: "AuroRouter",
  description: "Managed multi-provider model routing and quotas",
  manifest,
  register(api) {
    api.registerSpeechProvider(buildAuroRouterSpeechProvider);
    api.registerEmbeddingProvider(aurorouterEmbeddingProvider);
    api.registerWebSearchProvider(createAuroRouterWebSearchProvider());
    api.registerMediaUnderstandingProvider(aurorouterMediaUnderstandingProvider);
    api.registerDecisionProvider(buildAuroRouterDecisionProvider());
    api.registerImageGenerationProvider(buildAuroRouterImageGenerationProvider());
    api.registerModelCatalogProvider({
      provider: "aurorouter",
      kinds: ["image_generation"],
      liveCatalog: listAuroRouterImageModelCatalog,
    });
    api.registerGatewayMethod(
      "aurorouter.pool.get",
      async (request) => {
        const config = request.context.getRuntimeConfig();
        const signal = request.signal;
        const current = () => {
          signal?.throwIfAborted();
          request.client?.connectionSignal?.throwIfAborted();
          if (request.hasCurrentClientAuthority?.() === false) {
            throw new Error("Retired pool request");
          }
        };
        let result: AuroRouterPoolResult;
        try {
          current();
          const { resolveApiKeyForProvider } =
            await import("aurotrone/plugin-sdk/provider-auth-runtime");
          let token: string | undefined;
          try {
            token = (
              await resolveApiKeyForProvider({
                provider: "aurorouter",
                cfg: config,
                signal,
              })
            )?.apiKey;
          } catch {}
          current();
          if (!token) {
            result = {
              status: "not_configured",
              message:
                "No AuroRouter API key is available. Ask an admin to add one in Settings → Models.",
            };
          } else {
            const baseUrl = normalizeAuroRouterRootUrl(
              config.models?.providers?.aurorouter?.baseUrl,
            );
            const { response, release } = await fetchWithSsrFGuard(
              withTrustedEnvProxyGuardedFetchMode({
                url: `${baseUrl}/v1/pool`,
                init: { headers: { Accept: "application/json", Authorization: `Bearer ${token}` } },
                timeoutMs: TIMEOUT_MS,
                signal,
                policy: ssrfPolicyFromHttpBaseUrlAllowedHostname(baseUrl),
                auditContext: "aurorouter.pool",
              }),
            );
            try {
              if (response.status === 401 || response.status === 403) {
                result = {
                  status: "unauthorized",
                  message:
                    "AuroRouter rejected the API key. Ask an admin to replace the key Aurotrone uses.",
                };
              } else if (response.status === 404) {
                const body = readRecord(await readJson(response).catch(() => undefined));
                const error = readRecord(body?.error);
                result =
                  body?.code === "pool_status_hidden" ||
                  error?.code === "pool_status_hidden" ||
                  body?.error === "pool_status_hidden"
                    ? {
                        status: "hidden",
                        message: "Ask your AuroRouter admin to enable pool status for this policy.",
                      }
                    : unsupported();
              } else if (response.status === 405) {
                result = unsupported();
              } else if (!response.ok) {
                result = unavailable();
              } else {
                const pool = parseAuroRouterPool(await readJson(response));
                result = pool ? { status: "ok", pool } : unavailable();
              }
            } finally {
              void response.body?.cancel().catch(() => undefined);
              await release();
            }
          }
          current();
        } catch {
          result = unavailable();
        }
        request.respond(true, result);
      },
      { scope: "operator.read" },
    );
  },
  provider() {
    const unreachableCatalogs = new Map<string, Promise<unknown> | undefined>();
    return {
      label: "AuroRouter",
      docsPath: "/providers/aurorouter",
      classifyFailoverReason: ({ provider, status, code, errorMessage }) => {
        if (code === AUROROUTER_MODEL_NOT_OFFERED_CODE) {
          return "model_not_found";
        }
        if (code === AUROROUTER_POOL_UNAVAILABLE_CODE && status === undefined) {
          return "route_unavailable";
        }
        if (provider?.trim().toLowerCase() === PROVIDER_ID && status === 403) {
          if (code === "model_not_allowed") {
            return "route_unavailable";
          }
          if (code === undefined || code === "403") {
            try {
              const body = readRecord(JSON.parse(errorMessage.replace(/^403:\s*/, "")));
              if (readRecord(body?.error)?.code === "model_not_allowed") {
                return "route_unavailable";
              }
            } catch {}
          }
        }
        return provider?.trim().toLowerCase() === PROVIDER_ID &&
          status === 400 &&
          /\bcredit balance is too low\b/i.test(errorMessage)
          ? "route_unavailable"
          : undefined;
      },
      manifestAuth: {
        hint: "Credential-scoped access to approved models and budgets",
        noteTitle: "AuroRouter",
        noteMessage: [
          "Use the proxy key issued by your AuroRouter administrator.",
          "Aurotrone discovers only the models granted to that key.",
        ].join("\n"),
      },
      catalog: {
        order: "simple",
        run: async (ctx) => {
          const auth = ctx.resolveProviderAuth(PROVIDER_ID);
          let discoveryApiKey = auth.discoveryApiKey;
          if (!discoveryApiKey) {
            const { isProviderAuthError, resolveApiKeyForProvider } =
              await import("aurotrone/plugin-sdk/provider-auth-runtime");
            try {
              discoveryApiKey = (
                await resolveApiKeyForProvider({
                  provider: PROVIDER_ID,
                  cfg: ctx.config,
                  ...(ctx.agentDir ? { agentDir: ctx.agentDir } : {}),
                  ...(ctx.workspaceDir ? { workspaceDir: ctx.workspaceDir } : {}),
                  ...(auth.profileId ? { profileId: auth.profileId, lockedProfile: true } : {}),
                })
              )?.apiKey;
            } catch (error) {
              if (isProviderAuthError(error, "missing-provider-auth")) {
                return null;
              }
              throw error;
            }
          }
          const apiKey = auth.apiKey ?? discoveryApiKey;
          if (!apiKey || !discoveryApiKey) {
            return null;
          }
          return {
            provider: await buildAuroRouterProviderConfig({
              apiKey,
              discoveryApiKey,
              baseUrl: configuredBaseUrl(ctx.config),
            }),
          };
        },
      },
      augmentModelCatalog: ({ entries }) =>
        entries
          .filter(
            ({ provider, id, api }) =>
              provider === PROVIDER_ID && id === "openai/gpt-6-luna" && api === "openai-responses",
          )
          .map((entry) =>
            Object.assign({}, entry, {
              inference: { ...decisionCapabilities, chat: entry.inference?.chat ?? true },
            }),
          ),
      preferRuntimeResolvedModel: () => true,
      prepareDynamicModel: async (ctx) => {
        const { resolveApiKeyForProvider } =
          await import("aurotrone/plugin-sdk/provider-auth-runtime");
        const apiKey = (
          await resolveApiKeyForProvider({
            provider: PROVIDER_ID,
            cfg: ctx.config,
            ...(ctx.agentDir ? { agentDir: ctx.agentDir } : {}),
            ...(ctx.workspaceDir ? { workspaceDir: ctx.workspaceDir } : {}),
            ...(ctx.authProfileId ? { profileId: ctx.authProfileId, lockedProfile: true } : {}),
          })
        )?.apiKey;
        if (!apiKey) {
          return undefined;
        }
        const baseUrl = ctx.providerConfig?.baseUrl ?? configuredBaseUrl(ctx.config);
        const loadCatalog = () =>
          buildAuroRouterProviderConfig({
            apiKey,
            discoveryApiKey: apiKey,
            baseUrl,
            requestedModelId: ctx.modelId,
            requestedModelApi:
              ctx.providerConfig?.models?.find((model) => model.id === ctx.modelId)?.api ??
              ctx.modelRegistry?.find(PROVIDER_ID, ctx.modelId)?.api ??
              ctx.providerConfig?.api,
          });
        const scope = JSON.stringify([normalizeAuroRouterRootUrl(baseUrl), apiKey]);
        if (unreachableCatalogs.has(scope)) {
          if (!unreachableCatalogs.get(scope)) {
            unreachableCatalogs.set(
              scope,
              loadCatalog().then(
                () => unreachableCatalogs.delete(scope),
                (error: unknown) =>
                  error instanceof AuroRouterCatalogRefusal
                    ? unreachableCatalogs.delete(scope)
                    : unreachableCatalogs.set(scope, undefined),
              ),
            );
          }
          return undefined;
        }
        const providerConfig = await loadCatalog().catch(async (error: unknown) => {
          if (error instanceof AuroRouterCatalogRefusal) {
            throw error;
          }
          unreachableCatalogs.set(scope, undefined);
          const { createSubsystemLogger } = await import("aurotrone/plugin-sdk/runtime-env");
          createSubsystemLogger("aurorouter").warn(
            `catalog refresh failed; using the published row for ${ctx.modelId}: ${String(error)}`,
          );
          return undefined;
        });
        const model = providerConfig?.models.find((entry) => entry.id === ctx.modelId);
        if (!providerConfig || !model) {
          return undefined;
        }
        const route = {
          api: model.api ?? providerConfig.api,
          baseUrl: model.baseUrl ?? providerConfig.baseUrl,
        };
        return {
          ...model,
          ...route,
          provider: PROVIDER_ID,
          [Symbol.for("aurotrone.internal.endpoint-input.v1")]: {
            ...route,
            modalities: model.input,
          },
          input: model.input.filter(
            (entry): entry is "text" | "image" => entry === "text" || entry === "image",
          ),
        };
      },
      normalizeConfig: ({ providerConfig }) => {
        const baseUrl = normalizeAuroRouterApiBaseUrl(providerConfig.baseUrl);
        return baseUrl !== providerConfig.baseUrl ? { ...providerConfig, baseUrl } : undefined;
      },
      normalizeResolvedModel: ({ model }) => normalizeAuroRouterResolvedModel(model),
      resolveRequestOutputTokens: (model, options, transportLimit) => {
        if (model.api === "openai-completions") {
          return transportLimit;
        }
        return model.api === "bedrock-converse-stream" && !model.reasoning
          ? options.maxTokens
          : undefined;
      },
      createStreamFn: (ctx) =>
        ctx.model.api === "bedrock-converse-stream"
          ? loadBundledEntryExportSync<typeof createAuroRouterConverseStream>(import.meta.url, {
              specifier: "./converse-stream.js",
              exportName: "createAuroRouterConverseStream",
            })(ctx)
          : undefined,
      resolveFastModeSupport,
      resolveServiceTiers,
      resolveNativeWebSearch,
      wrapSimpleCompletionStreamFn: (ctx) =>
        wrapAuroRouterProviderStream({ ...ctx, nativeWebSearchAllowedByToolPolicy: false }),
      wrapStreamFn: wrapAuroRouterProviderStream,
      resolveTransportTurnState: (ctx) => {
        if (!ctx.model || ctx.transport !== "stream") {
          return undefined;
        }
        return loadBundledEntryExportSync<typeof resolveOpenCodeProxyTurnState>(import.meta.url, {
          specifier: "./stream-runtime.js",
          exportName: "resolveOpenCodeProxyTurnState",
        })(ctx);
      },
      buildReplayPolicy: (ctx) => {
        if (ctx.modelApi === "openai-completions" && ctx.modelId?.startsWith("mistral/")) {
          return mistralReplay.buildReplayPolicy?.(ctx);
        }
        if (ctx.modelApi === "anthropic-messages" || ctx.modelApi === "bedrock-converse-stream") {
          return anthropicReplay.buildReplayPolicy?.(ctx);
        }
        if (ctx.modelApi === "google-generative-ai") {
          return googleReplay.buildReplayPolicy?.(ctx);
        }
        return openAiReplay.buildReplayPolicy?.(ctx);
      },
      sanitizeReplayHistoryAsync: (ctx) =>
        ctx.modelApi === "google-generative-ai"
          ? googleReplay.sanitizeReplayHistoryAsync?.(ctx)
          : undefined,
      resolveReasoningOutputMode: ({ modelApi }) =>
        modelApi === "google-generative-ai" ? "native" : undefined,
      resolveThinkingProfile: resolveAuroRouterThinkingProfile,
      normalizeToolSchemas: (ctx) => resolveToolFamily(ctx.modelId ?? "").normalizeToolSchemas(ctx),
      inspectToolSchemas: (ctx) => resolveToolFamily(ctx.modelId ?? "").inspectToolSchemas(ctx),
      isModernModelRef: () => true,
      resolveUsageAuth: async (ctx) => {
        const apiKey = (
          await ctx.resolveApiKeyCandidatesFromConfigAndStore?.({
            envDirect: [ctx.env[ENV_VAR]],
          })
        )?.[0];
        return apiKey ? { token: apiKey } : null;
      },
      fetchUsageSnapshot: async (ctx) =>
        await fetchAuroRouterUsage({
          token: ctx.token,
          baseUrl: configuredBaseUrl(ctx.config),
          timeoutMs: ctx.timeoutMs,
          signal: ctx.signal,
        }),
    };
  },
});
