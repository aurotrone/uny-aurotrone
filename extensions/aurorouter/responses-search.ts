import {
  buildResponsesSearchPayload,
  buildResponsesSearchRequest,
  requireResponsesSearchTextAndCitations,
} from "aurotrone/plugin-sdk/provider-web-search";
import { asOptionalRecord } from "aurotrone/plugin-sdk/string-coerce-runtime";
import type { AuroRouterCapabilityOffer } from "./capability-offers.js";

export function isAuroRouterXaiSearchOffer(offer: AuroRouterCapabilityOffer): boolean {
  const model = offer.model;
  const native = asOptionalRecord(model?.nativeCapabilities);
  const responses = asOptionalRecord(asOptionalRecord(native?.endpoints)?.responses);
  const admission = offer.hostedToolAdmission;
  return (
    offer.providerId === "xai" &&
    offer.endpoint === "responses" &&
    offer.requestFormat === "openai.responses" &&
    offer.responseFormat === "openai.responses" &&
    offer.methods.includes("POST") &&
    (offer.routeKind === "native" || offer.routeKind === "manifest") &&
    model?.upstream === "grok-4.7" &&
    Array.isArray(model.capabilities) &&
    model.capabilities.includes("llm.responses") &&
    Array.isArray(model.supportedReasoningEfforts) &&
    model.supportedReasoningEfforts.includes("low") &&
    native?.version === "aurorouter.native-capabilities.v1" &&
    Array.isArray(responses?.hostedTools) &&
    responses.hostedTools.every((tool) => typeof tool === "string") &&
    responses.hostedTools.includes("web_search") &&
    admission?.version === "aurorouter.hosted-tool-admission.v1" &&
    admission.web_search === "admitted"
  );
}

export function prepareAuroRouterXaiSearch(offer: AuroRouterCapabilityOffer, query: string) {
  return {
    url: offer.url,
    body: buildResponsesSearchRequest({
      model: "grok-4.7",
      inputText: query,
      tools: [{ type: "web_search" }],
      reasoningEffort: "low",
    }),
  };
}

export function readAuroRouterXaiSearch(payload: unknown, query: string, tookMs: number) {
  const data = asOptionalRecord(payload);
  if (data?.status === "failed" || data?.status === "incomplete") {
    throw new Error(`AuroRouter xAI web search returned ${data.status}`);
  }
  if (
    data?.status !== "completed" ||
    data.model !== "grok-4.7" ||
    data.error != null ||
    data.incomplete_details != null ||
    !Array.isArray(data.output)
  ) {
    throw new Error("AuroRouter xAI web search returned a malformed or nonterminal response");
  }
  const answer = requireResponsesSearchTextAndCitations(data, "AuroRouter xAI web search", 20_000);
  return buildResponsesSearchPayload({
    query,
    provider: "aurorouter",
    model: "grok-4.7",
    tookMs,
    ...answer,
  });
}
