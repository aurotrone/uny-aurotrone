import type { ModelCostConfig } from "@aurotrone/llm-core";
import type { AurotroneConfig } from "../config/types.aurotrone.js";
import {
  captureModelCostPricing,
  resolveModelCostConfigFingerprint,
  type CapturedModelCostPricing,
} from "../model-catalog/usage-pricing.js";
import { getAsyncWorkSignal } from "../shared/async-work-scope.js";
import { racePromiseWithAbortSignal } from "./abort-signal.js";
import {
  applyUsageCostEstimate,
  needsUsageCostEstimate,
  parseUsageCostTranscriptRecord,
  type UsageCostResolver,
} from "./session-cost-usage-pricing.js";
import type { ParsedTranscriptEntry } from "./session-cost-usage.types.js";

export async function resolveUsageCostPricingFingerprint(
  config?: AurotroneConfig,
  agentDir?: string,
): Promise<string> {
  return await resolveModelCostConfigFingerprint(config, agentDir);
}

export async function prepareUsageCostPricing(
  config?: AurotroneConfig,
  agentDir?: string,
): Promise<CapturedModelCostPricing> {
  return await racePromiseWithAbortSignal(
    () => captureModelCostPricing(config, agentDir),
    getAsyncWorkSignal(),
    (aborted) => aborted.reason,
  );
}

export async function createUsageCostResolver(
  params?: { config?: AurotroneConfig; agentDir?: string },
  pricing?: CapturedModelCostPricing,
  cache = true,
): Promise<UsageCostResolver> {
  const capturedPricing =
    pricing ?? (await prepareUsageCostPricing(params?.config, params?.agentDir));
  if (!cache) {
    return ({ provider, model }) => capturedPricing.resolve(provider, model);
  }
  const prices = new Map<string, ModelCostConfig | undefined>();
  return ({ provider, model }) => {
    const key = `${provider ?? ""}\0${model ?? ""}`;
    if (prices.has(key)) {
      return prices.get(key);
    }
    const cost = capturedPricing.resolve(provider, model);
    prices.set(key, cost);
    return cost;
  };
}

export async function parseUsageCostTranscriptEntryAsync(
  parsed: Record<string, unknown>,
  prepareCost: () => Promise<UsageCostResolver>,
): Promise<ParsedTranscriptEntry | null> {
  const entry = parseUsageCostTranscriptRecord(parsed);
  if (!needsUsageCostEstimate(entry)) {
    return entry;
  }
  return applyUsageCostEstimate(entry, await prepareCost());
}
