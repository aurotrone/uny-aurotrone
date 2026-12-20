import { isDeepStrictEqual } from "node:util";
import { isRecord } from "@aurotrone/normalization-core/record-coerce";
import {
  isAurotroneDeliveryMirrorAssistantMessage,
  AUROTRONE_TRANSCRIPT_ARTIFACT_API,
} from "../../shared/transcript-only-aurotrone-assistant.js";

export function messagesMatchForIdempotentReplay(stored: unknown, candidate: unknown): boolean {
  const storedDelivery = isRecord(stored) ? stored.aurotroneDelivery : undefined;
  const legacyMediaMirror =
    isRecord(stored) &&
    isAurotroneDeliveryMirrorAssistantMessage(stored) &&
    (stored.api === AUROTRONE_TRANSCRIPT_ARTIFACT_API || stored.api === "openai-responses") &&
    (storedDelivery === undefined ||
      (isRecord(storedDelivery) && !Object.hasOwn(storedDelivery, "mediaUrls")));
  const serializedShape = (message: unknown, projectLegacyMedia = false): unknown => {
    if (!isRecord(message)) {
      return message;
    }
    const { timestamp: _timestamp, ...stable } = message;
    if (
      projectLegacyMedia &&
      isRecord(stable.aurotroneDelivery) &&
      Array.isArray(stable.aurotroneDelivery.mediaUrls) &&
      stable.aurotroneDelivery.mediaUrls.every((url) => typeof url === "string")
    ) {
      const { mediaUrls: _mediaUrls, ...delivery } = stable.aurotroneDelivery;
      if (storedDelivery === undefined && Object.keys(delivery).length === 0) {
        delete stable.aurotroneDelivery;
      } else {
        stable.aurotroneDelivery = delivery;
      }
    }
    const serialized = JSON.stringify(stable);
    return serialized === undefined ? undefined : JSON.parse(serialized);
  };
  return isDeepStrictEqual(serializedShape(stored), serializedShape(candidate, legacyMediaMirror));
}
