import type { ProviderPlugin } from "aurotrone/plugin-sdk/plugin-entry";
import {
  createProviderOperationDeadline,
  createProviderOperationTimeoutResolver,
  readProviderBinaryResponse,
} from "aurotrone/plugin-sdk/provider-http";
import { createConverseStreamFn } from "aurotrone/plugin-sdk/provider-stream-family";
import { fetchWithSsrFGuard, mergeSsrFPolicies } from "aurotrone/plugin-sdk/ssrf-runtime";
import { asOptionalRecord } from "aurotrone/plugin-sdk/string-coerce-runtime";
import {
  fetchAuroRouterCapabilityOffers,
  resolveAuroRouterCapabilityHttpContext,
} from "./capability-offers.js";
import { CONVERSE_MODEL, converseBaseUrl, selectConverseOffer } from "./converse-offer.js";
import { AUROROUTER_ROUTE_METADATA_KEY } from "./provider-policy-api.js";

const MAX_BYTES = 2 * 1024 * 1024;

export function createAuroRouterConverseStream(
  ctx: Parameters<NonNullable<ProviderPlugin["createStreamFn"]>>[0],
) {
  const route = asOptionalRecord(ctx.model.params?.[AUROROUTER_ROUTE_METADATA_KEY]);
  return createConverseStreamFn(async (model, options) => {
    options.signal?.throwIfAborted();
    if (
      ctx.provider !== "aurorouter" ||
      model.provider !== "aurorouter" ||
      ctx.modelId !== "aws-bedrock/" + CONVERSE_MODEL ||
      model.id !== CONVERSE_MODEL ||
      route?.api !== model.api ||
      route.upstreamModel !== model.id ||
      route.baseUrl !== model.baseUrl
    ) {
      throw new Error("AuroRouter Converse requires its exact catalog-selected model and route");
    }
    const auth = ctx.requestAuth
      ? await ctx.requestAuth.resolve({ signal: options.signal })
      : { apiKey: options.apiKey?.trim() ?? "", assertCurrent() {} };
    if (!auth.apiKey || auth.apiKey === "AUROROUTER_API_KEY") {
      throw new Error("AuroRouter Converse requires the selected proxy key");
    }
    auth.assertCurrent();
    const http = resolveAuroRouterCapabilityHttpContext(ctx.config ?? {}, auth.apiKey, "llm");
    const remaining = createProviderOperationTimeoutResolver({
      deadline: createProviderOperationDeadline({
        timeoutMs: options.timeoutMs ?? 120_000,
        label: "AuroRouter Converse",
      }),
      defaultTimeoutMs: 120_000,
    });
    const offers = await fetchAuroRouterCapabilityOffers({
      context: http,
      timeoutMs: remaining,
      signal: options.signal,
      requireFreshProxyCatalog: true,
    });
    const offer = selectConverseOffer(offers, ctx.modelId, model.id);
    if (!offer || converseBaseUrl(offer) !== model.baseUrl) {
      throw new Error("AuroRouter Converse has no current matching proxy-key offer");
    }
    const sdkPath =
      new URL(model.baseUrl).pathname.replace(/\/+$/u, "") +
      "/model/" +
      encodeURIComponent(model.id) +
      "/converse-stream";
    return {
      endpoint: model.baseUrl,
      apiKey: auth.apiKey,
      async send(request, signal) {
        const serialized =
          typeof request.body === "string"
            ? Buffer.from(request.body, "utf8")
            : request.body instanceof Uint8Array
              ? request.body
              : undefined;
        if (
          request.method !== "POST" ||
          request.path !== sdkPath ||
          Object.keys(request.query).length ||
          !serialized ||
          serialized.byteLength > MAX_BYTES
        ) {
          throw new Error("AuroRouter Converse rejected the serialized SDK request");
        }
        const json = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(serialized);
        const payload: unknown = JSON.parse(json);
        const record = asOptionalRecord(payload);
        if (!record || "modelId" in record || "model" in record) {
          throw new Error("AuroRouter Converse model belongs to the selected path");
        }
        const body =
          offer.routeKind === "manifest"
            ? JSON.stringify({
                method: "POST",
                pathParams: { model: model.id },
                query: {},
                body: payload,
              })
            : json;
        if (Buffer.byteLength(body) > MAX_BYTES) {
          throw new Error("AuroRouter Converse envelope exceeds the request limit");
        }
        const headers = new Headers({
          Authorization: "Bearer " + auth.apiKey,
          "Content-Type": "application/json",
          Accept: "application/vnd.amazon.eventstream",
          "X-AuroRouter-Client": "aurotrone",
        });
        for (const [name, value] of Object.entries({ ...model.headers, ...options.headers })) {
          if (
            /^x-aurorouter-(?:agent-id|session-id|request-id)$/iu.test(name) &&
            typeof value === "string"
          ) {
            headers.set(name, value);
          }
        }
        const { response, release, finalUrl } = await fetchWithSsrFGuard({
          url: offer.url,
          init: { method: "POST", headers, body, signal },
          timeoutMs: remaining(),
          maxRedirects: 0,
          policy: mergeSsrFPolicies(
            http.ssrfPolicy,
            http.allowPrivateNetwork ? { allowPrivateNetwork: true } : undefined,
          ),
          dispatcherPolicy: http.dispatcherPolicy,
          auditContext: "aurorouter.converse",
          beforeRequest: () => {
            signal?.throwIfAborted();
            auth.assertCurrent();
          },
        });
        try {
          if (
            response.status !== 200 ||
            finalUrl !== offer.url ||
            response.redirected ||
            response.headers.get("content-type")?.trim().toLowerCase() !==
              "application/vnd.amazon.eventstream" ||
            response.headers.has("content-range") ||
            ![null, "identity"].includes(response.headers.get("content-encoding"))
          ) {
            throw new Error("AuroRouter Converse did not return a complete EventStream response");
          }
          const bytes = await readProviderBinaryResponse(
            response,
            "AuroRouter Converse",
            "EventStream",
            {
              maxBytes: MAX_BYTES,
              timeoutMs: remaining,
            },
          );
          signal?.throwIfAborted();
          return {
            statusCode: response.status,
            headers: Object.fromEntries(response.headers),
            body: bytes,
          };
        } finally {
          void response.body?.cancel().catch(() => undefined);
          await release();
        }
      },
    };
  });
}
