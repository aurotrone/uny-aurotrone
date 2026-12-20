import { withTrustedEnvProxyGuardedFetchMode } from "aurotrone/plugin-sdk/fetch-runtime";
import {
  buildUsageErrorSnapshot,
  type ProviderUsageSnapshot,
} from "aurotrone/plugin-sdk/provider-usage";
import { readResponseWithLimit } from "aurotrone/plugin-sdk/response-limit-runtime";
import {
  fetchWithSsrFGuard,
  ssrfPolicyFromHttpBaseUrlAllowedHostname,
} from "aurotrone/plugin-sdk/ssrf-runtime";
import { asFiniteNumberInRange, asOptionalRecord } from "aurotrone/plugin-sdk/string-coerce-runtime";
import { normalizeAuroRouterRootUrl } from "./base-url.js";

const AUROROUTER_USAGE_RESPONSE_MAX_BYTES = 1024 * 1024;

type AuroRouterUsagePayload = {
  budget?: {
    configured?: unknown;
    ledger?: unknown;
    windowKey?: unknown;
    limitMicros?: unknown;
    spentMicros?: unknown;
    remainingMicros?: unknown;
  };
  usage?: {
    summary?: {
      requestCount?: unknown;
      totalTokens?: unknown;
      actualCostMicros?: unknown;
    };
  };
};

function formatUsd(micros: number): string {
  const dollars = micros / 1_000_000;
  return dollars < 0.01 && dollars > 0 ? `$${dollars.toFixed(4)}` : `$${dollars.toFixed(2)}`;
}

function formatCount(value: number): string {
  return new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 }).format(value);
}

function resolveMonthlyResetAt(windowKey: unknown): number | undefined {
  if (typeof windowKey !== "string") {
    return undefined;
  }
  const match = windowKey.match(/\/(\d{4})-(\d{2})$/u);
  if (!match) {
    return undefined;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  return Number.isSafeInteger(year) && month >= 1 && month <= 12
    ? Date.UTC(year, month, 1)
    : undefined;
}

function buildSummary(payload: AuroRouterUsagePayload): string | undefined {
  const summary = payload.usage?.summary;
  const requests = asFiniteNumberInRange(summary?.requestCount, { min: 0 });
  const tokens = asFiniteNumberInRange(summary?.totalTokens, { min: 0 });
  const costMicros = asFiniteNumberInRange(summary?.actualCostMicros, { min: 0 });
  const parts = [
    requests === undefined ? undefined : `${formatCount(requests)} requests`,
    tokens === undefined ? undefined : `${formatCount(tokens)} tokens`,
    costMicros === undefined ? undefined : `${formatUsd(costMicros)} used`,
  ].filter((part): part is string => Boolean(part));
  return parts.length > 0 ? parts.join(" · ") : undefined;
}

async function readAuroRouterUsagePayload(
  response: Response,
): Promise<AuroRouterUsagePayload | undefined> {
  const buffer = await readResponseWithLimit(response, AUROROUTER_USAGE_RESPONSE_MAX_BYTES, {
    onOverflow: ({ maxBytes }) => new Error(`AuroRouter usage response exceeds ${maxBytes} bytes`),
  });
  try {
    const payload: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(buffer));
    return asOptionalRecord(payload) as AuroRouterUsagePayload | undefined;
  } catch {
    return undefined;
  }
}

export async function fetchAuroRouterUsage(params: {
  token: string;
  baseUrl?: string;
  timeoutMs: number;
  signal?: AbortSignal;
}): Promise<ProviderUsageSnapshot> {
  const rootUrl = normalizeAuroRouterRootUrl(params.baseUrl);
  const { response, release } = await fetchWithSsrFGuard(
    withTrustedEnvProxyGuardedFetchMode({
      url: `${rootUrl}/v1/usage`,
      init: {
        headers: {
          Accept: "application/json",
          Authorization: `Bearer ${params.token}`,
        },
      },
      timeoutMs: params.timeoutMs,
      signal: params.signal,
      policy: ssrfPolicyFromHttpBaseUrlAllowedHostname(rootUrl),
      auditContext: "aurorouter.usage",
    }),
  );
  try {
    if (!response.ok) {
      void response.body?.cancel().catch(() => undefined);
      throw new Error(`AuroRouter usage request failed (HTTP ${response.status})`);
    }
    const payload = await readAuroRouterUsagePayload(response);
    if (!payload) {
      return buildUsageErrorSnapshot("aurorouter", "Malformed usage response");
    }
    const budget = payload.budget;
    const limitMicros = asFiniteNumberInRange(budget?.limitMicros, { min: 0 });
    const spentMicros = asFiniteNumberInRange(budget?.spentMicros, { min: 0 });
    const costMicros = asFiniteNumberInRange(payload.usage?.summary?.actualCostMicros, { min: 0 });
    const resetAt = resolveMonthlyResetAt(budget?.windowKey);
    const windows = [];
    if (budget?.configured === true && limitMicros !== undefined && spentMicros !== undefined) {
      windows.push({
        label: "Monthly budget",
        usedPercent: limitMicros === 0 ? 100 : Math.min(100, (spentMicros / limitMicros) * 100),
        resetAt,
      });
    }
    const billing: ProviderUsageSnapshot["billing"] =
      budget?.configured === true && limitMicros !== undefined && spentMicros !== undefined
        ? [
            {
              type: "budget",
              used: spentMicros / 1_000_000,
              limit: limitMicros / 1_000_000,
              unit: "USD",
              period: "month",
              resetAt,
            },
          ]
        : costMicros !== undefined
          ? [{ type: "spend", amount: costMicros / 1_000_000, unit: "USD" }]
          : undefined;
    return {
      provider: "aurorouter",
      displayName: "AuroRouter",
      windows,
      ...(billing ? { billing } : {}),
      summary: buildSummary(payload),
      plan: budget?.configured === true ? "Managed monthly budget" : "Unmetered proxy key",
    };
  } finally {
    await release();
  }
}
