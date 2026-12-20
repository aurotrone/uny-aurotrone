import type {
  DecisionBatchV2,
  DecisionProviderContextV2,
  ProviderDecisionOutcomeV2,
} from "aurotrone/plugin-sdk/decisions";
import { evaluateDecisionHttp } from "aurotrone/plugin-sdk/decisions-http-runtime";
import {
  evaluateOpenAICompatibleDecision,
  supportsOpenAIDecisionBatch,
} from "aurotrone/plugin-sdk/decisions-openai-runtime";
import { isRecord } from "aurotrone/plugin-sdk/string-coerce-runtime";
import { normalizeAuroRouterRootUrl } from "./base-url.js";
import { grantsLuna } from "./decision-catalog.js";

export async function evaluateAuroRouterDecision(
  batch: DecisionBatchV2,
  context: DecisionProviderContextV2,
): Promise<ProviderDecisionOutcomeV2> {
  context.signal.throwIfAborted();
  if (
    context.model.provider !== "aurorouter" ||
    context.model.id !== "openai/gpt-6-luna" ||
    context.model.api !== "openai-responses" ||
    !supportsOpenAIDecisionBatch(batch, context.reasoning)
  ) {
    return { status: "unavailable", reason: "unsupported-input" };
  }
  const root = normalizeAuroRouterRootUrl(context.model.baseUrl);
  const grant = await evaluateDecisionHttp(context, {
    provider: "aurorouter",
    baseUrl: root,
    endpointPath: "v1/catalog",
    maxResponseBytes: 4_194_304,
    decode: (payload) =>
      !isRecord(payload) || !Array.isArray(payload.providers)
        ? { status: "unavailable", reason: "invalid-response" }
        : grantsLuna(payload.providers)
          ? { status: "ready" as const }
          : { status: "unavailable", reason: "unsupported-input" },
  });
  if (grant.status !== "ready") {
    return grant;
  }
  return evaluateOpenAICompatibleDecision(batch, context, {
    provider: "aurorouter",
    baseUrl: root + "/v1/native/openai/v1",
    modelId: "gpt-6-luna",
  });
}
