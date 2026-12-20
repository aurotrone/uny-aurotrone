import { resolveApiKeyForProvider } from "aurotrone/plugin-sdk/provider-auth-runtime";
import {
  createProviderOperationDeadline,
  createProviderOperationTimeoutResolver,
  fetchWithTimeoutGuarded,
  readProviderJsonResponse,
} from "aurotrone/plugin-sdk/provider-http";
import {
  externalContentStamp,
  nativeWebSearchCodecs,
  readPositiveIntegerParam,
  readStringParam,
  wrapWebContent,
  type WebSearchProviderPlugin,
  type WebSearchProviderToolExecutionContext,
} from "aurotrone/plugin-sdk/provider-web-search";
import { mergeSsrFPolicies } from "aurotrone/plugin-sdk/ssrf-runtime";
import { asOptionalRecord } from "aurotrone/plugin-sdk/string-coerce-runtime";
import { truncateUtf16Safe } from "aurotrone/plugin-sdk/text-utility-runtime";
import {
  fetchAuroRouterCapabilityOffers,
  resolveAuroRouterCapabilityHttpContext,
} from "./capability-offers.js";
import {
  isAuroRouterXaiSearchOffer,
  prepareAuroRouterXaiSearch,
  readAuroRouterXaiSearch,
} from "./responses-search.js";

export async function searchAuroRouter(
  ctx: Parameters<WebSearchProviderPlugin["createTool"]>[0],
  args: Record<string, unknown>,
  execution?: WebSearchProviderToolExecutionContext,
): Promise<Record<string, unknown>> {
  const startedAt = Date.now();
  const query = readStringParam(args, "query", { required: true });
  if (!query.trim() || query.length > 4_000) {
    throw new Error("AuroRouter search requires 1-4000 query characters");
  }
  const count = readPositiveIntegerParam(args, "count", { max: 10 }) ?? 5;
  const timeoutMs = createProviderOperationTimeoutResolver({
    deadline: createProviderOperationDeadline({ timeoutMs: 30_000, label: "AuroRouter search" }),
    defaultTimeoutMs: 30_000,
  });
  execution?.signal?.throwIfAborted();
  execution?.assertCurrent?.();
  const cfg = ctx.config ?? {};
  const auth = await resolveApiKeyForProvider({
    provider: "aurorouter",
    cfg,
    agentDir: ctx.agentDir,
    signal: execution?.signal,
  });
  if (!auth.apiKey) {
    throw new Error("Configure a AuroRouter API key for web search");
  }
  const context = resolveAuroRouterCapabilityHttpContext(cfg, auth.apiKey);
  const offers = await fetchAuroRouterCapabilityOffers({
    context,
    timeoutMs,
    signal: execution?.signal,
  });
  const offer = offers.find((candidate) => {
    if (isAuroRouterXaiSearchOffer(candidate)) {
      return true;
    }
    const codec = searchCodec(candidate.requestFormat);
    return (
      codec &&
      candidate.responseFormat === candidate.requestFormat &&
      candidate.methods.includes(codec.method) &&
      (candidate.routeKind === "native" || candidate.routeKind === "manifest") &&
      (!candidate.model ||
        (Array.isArray(candidate.model.capabilities) &&
          candidate.model.capabilities.includes("web.search")))
    );
  });
  const codec = offer && searchCodec(offer.requestFormat);
  const xaiSearch = offer?.requestFormat === "openai.responses";
  if (!offer || (!codec && !xaiSearch)) {
    throw new Error("AuroRouter has no eligible search offer with a supported wire format");
  }
  if (offer.requestFormat === "parallel.search" && query.length > 200) {
    throw new Error("AuroRouter Parallel search accepts at most 200 query characters");
  }
  if (offer.requestFormat === "perplexity.search" && Buffer.byteLength(query, "utf8") > 8_192) {
    throw new Error("AuroRouter Perplexity search accepts at most 8192 UTF-8 query bytes");
  }
  const request = xaiSearch
    ? prepareAuroRouterXaiSearch(offer, query)
    : codec?.request(offer.url, query, count);
  if (!request) {
    throw new Error("AuroRouter search has no supported request codec");
  }
  execution?.signal?.throwIfAborted();
  execution?.assertCurrent?.();
  const headers = new Headers(context.headers);
  headers.set("Accept", "application/json");
  if ("body" in request) {
    headers.set("Content-Type", "application/json");
  }
  const { response, release } = await fetchWithTimeoutGuarded(
    request.url,
    {
      method: xaiSearch ? "POST" : codec?.method,
      headers,
      body:
        "body" in request
          ? JSON.stringify(offer.routeKind === "manifest" ? { body: request.body } : request.body)
          : undefined,
      signal: execution?.signal,
    },
    timeoutMs(),
    fetch,
    {
      ssrfPolicy: mergeSsrFPolicies(
        context.ssrfPolicy,
        context.allowPrivateNetwork ? { allowPrivateNetwork: true } : undefined,
      ),
      dispatcherPolicy: context.dispatcherPolicy,
      auditContext: "aurorouter.web-search",
      maxRedirects: xaiSearch ? 0 : undefined,
    },
  );
  try {
    if (!response.ok) {
      throw new Error(`AuroRouter search failed (HTTP ${response.status})`);
    }
    if (xaiSearch && (response.status !== 200 || response.headers.has("content-range"))) {
      throw new Error("AuroRouter xAI web search requires a complete HTTP 200 response");
    }
    const payload = asOptionalRecord(
      await readProviderJsonResponse(response, "aurorouter.web-search", {
        maxBytes: 1024 * 1024,
        timeoutMs,
      }),
    );
    timeoutMs();
    execution?.signal?.throwIfAborted();
    execution?.assertCurrent?.();
    if (xaiSearch) {
      return readAuroRouterXaiSearch(payload, query, Date.now() - startedAt);
    }
    const envelope =
      offer.requestFormat === "brave.search" ? asOptionalRecord(payload?.web) : payload;
    if (!Array.isArray(envelope?.results)) {
      throw new Error("AuroRouter search returned a malformed result");
    }
    const results = (codec?.results(payload, count) ?? []).flatMap((row) => {
      let url: URL;
      try {
        url = new URL(row.url);
      } catch {
        return [];
      }
      if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) {
        return [];
      }
      return [{ ...row, url: url.href }];
    });
    return {
      query,
      provider: "aurorouter",
      count: results.length,
      results,
      externalContent: externalContentStamp("aurorouter"),
    };
  } finally {
    void response.body?.cancel().catch(() => undefined);
    await release();
  }
}

function searchCodec(format: string) {
  if (Object.hasOwn(nativeWebSearchCodecs, format)) {
    // SAFETY: The own-property check restricts the wire format to a declared codec key.
    return nativeWebSearchCodecs[format as keyof typeof nativeWebSearchCodecs];
  }
  return format === "tavily.search" ? tavilySearchCodec : undefined;
}

const tavilySearchCodec = {
  method: "POST",
  request(url: string, query: string, count: number) {
    return { url, body: { query, max_results: count } };
  },
  results(payload: unknown, count: number) {
    const results = asOptionalRecord(payload)?.results;
    return (Array.isArray(results) ? results : []).slice(0, count).flatMap((value: unknown) => {
      const row = asOptionalRecord(value);
      if (typeof row?.url !== "string") {
        return [];
      }
      return [
        {
          url: row.url,
          title: wrapWebContent(
            typeof row.title === "string" ? truncateUtf16Safe(row.title, 500) : "",
            "web_search",
          ),
          snippet: wrapWebContent(
            typeof row.content === "string" ? truncateUtf16Safe(row.content, 4_000) : "",
            "web_search",
          ),
        },
      ];
    });
  },
};
