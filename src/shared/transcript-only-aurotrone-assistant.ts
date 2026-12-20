import { asOptionalRecord } from "@aurotrone/normalization-core/record-coerce";
import { AUROTRONE_TRANSCRIPT_ARTIFACT_PROVIDER } from "../../packages/agent-core/src/harness/session/transcript-model.js";
import { MODEL_FALLBACK_NOTICE_KIND } from "./model-fallback-notice.js";

export { AUROTRONE_TRANSCRIPT_ARTIFACT_PROVIDER } from "../../packages/agent-core/src/harness/session/transcript-model.js";

export const AUROTRONE_TRANSCRIPT_ARTIFACT_API = "aurotrone-transcript" as const;
export const AUROTRONE_DELIVERY_MIRROR_MODEL = "delivery-mirror" as const;
export const SUBAGENT_COMPLETION_DIRECT_DELIVERY_KIND = "subagent-completion-direct" as const;
export const AUTOMATION_RESULT_MODEL = "automation-result" as const;
export const SUBAGENT_COMPLETION_RESULT_KIND = "subagent-completion" as const;
export const CRON_DIRECT_DELIVERY_CONTEXT_KIND = "cron-direct-delivery-context" as const;
export const PLUGIN_NOTICE_KIND = "plugin-notice" as const;
const AUROTRONE_GATEWAY_INJECTED_MODEL = "gateway-injected" as const;

const TRANSCRIPT_ONLY_AUROTRONE_ASSISTANT_MODELS = new Set<string>([
  AUROTRONE_DELIVERY_MIRROR_MODEL,
  AUROTRONE_GATEWAY_INJECTED_MODEL,
]);
const AUROTRONE_DELIVERY_MIRROR_KINDS = new Set([
  "channel-final",
  "channel-final-suppressed",
  "message-tool-source-reply",
  CRON_DIRECT_DELIVERY_CONTEXT_KIND,
  SUBAGENT_COMPLETION_DIRECT_DELIVERY_KIND,
  PLUGIN_NOTICE_KIND,
  MODEL_FALLBACK_NOTICE_KIND,
]);

function isAurotroneDeliveryMirrorMarker(value: unknown): boolean {
  const kind = asOptionalRecord(value)?.kind;
  return typeof kind === "string" && AUROTRONE_DELIVERY_MIRROR_KINDS.has(kind);
}

export function isTranscriptOnlyAurotroneAssistantModel(provider: unknown, model: unknown): boolean {
  return (
    provider === AUROTRONE_TRANSCRIPT_ARTIFACT_PROVIDER &&
    typeof model === "string" &&
    TRANSCRIPT_ONLY_AUROTRONE_ASSISTANT_MODELS.has(model)
  );
}

export function isTranscriptOnlyAurotroneAssistantMessage(message: unknown): boolean {
  const entry = asOptionalRecord(message);
  if (entry?.role !== "assistant") {
    return false;
  }
  if (isTranscriptOnlyAurotroneAssistantModel(entry.provider, entry.model)) {
    return true;
  }
  return isAurotroneDeliveryMirrorMarker(entry.aurotroneDeliveryMirror);
}

export const STOPPED_PARTIAL_MODEL_TAG = "[Response interrupted]";

export function isStoppedPartialMessage(message: unknown): boolean {
  return asOptionalRecord(asOptionalRecord(message)?.aurotroneAbort)?.aborted === true;
}

export function isExcludedFromModelReplay(message: unknown): boolean {
  if (!isTranscriptOnlyAurotroneAssistantMessage(message)) {
    return false;
  }
  const content = asOptionalRecord(message)?.content;
  return !(
    isStoppedPartialMessage(message) &&
    Array.isArray(content) &&
    content.some((block) => {
      const text = asOptionalRecord(block)?.text;
      return typeof text === "string" && text.trim() !== "" && text !== STOPPED_PARTIAL_MODEL_TAG;
    })
  );
}

export function isAurotroneMessageToolMirrorAssistantMessage(message: unknown): boolean {
  const entry = asOptionalRecord(message);
  return entry?.role === "assistant" && entry.aurotroneMessageToolMirror !== undefined;
}

export function isAurotroneDeliveryMirrorAssistantMessage(message: unknown): boolean {
  const entry = asOptionalRecord(message);
  return (
    entry?.role === "assistant" &&
    entry.provider === AUROTRONE_TRANSCRIPT_ARTIFACT_PROVIDER &&
    entry.model === AUROTRONE_DELIVERY_MIRROR_MODEL
  );
}

export function isAurotroneAutomationResultMessage(message: unknown): boolean {
  const entry = asOptionalRecord(message);
  return (
    entry?.role === "assistant" &&
    entry.provider === AUROTRONE_TRANSCRIPT_ARTIFACT_PROVIDER &&
    entry.model === AUTOMATION_RESULT_MODEL
  );
}

export function isAurotroneSubagentCompletionMirrorAssistantMessage(message: unknown): boolean {
  const entry = asOptionalRecord(message);
  if (
    isAurotroneAutomationResultMessage(entry) &&
    asOptionalRecord(entry?.aurotroneAutomation)?.kind === SUBAGENT_COMPLETION_RESULT_KIND
  ) {
    return true;
  }
  return (
    isAurotroneDeliveryMirrorAssistantMessage(entry) &&
    asOptionalRecord(entry?.aurotroneDeliveryMirror)?.kind ===
      SUBAGENT_COMPLETION_DIRECT_DELIVERY_KIND
  );
}
