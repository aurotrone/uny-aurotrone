import { asOptionalRecord } from "@aurotrone/normalization-core/record-coerce";
import type { AgentMessage } from "../../types.js";

export const BACKGROUND_RESULT_PLACEMENT_CUSTOM_TYPE = "aurotrone.background-result-placement";

export type BackgroundResultPlacement = {
  afterEntryId: string | null;
  resultEntryIds: string[];
};

export function isPendingBackgroundResultMessage(message: unknown): message is Extract<
  AgentMessage,
  { role: "assistant" }
> & {
  excludeFromContext: true;
  aurotroneModelPlacement: "pending";
} {
  const value = asOptionalRecord(message);
  return (
    value?.role === "assistant" &&
    value.provider === "aurotrone" &&
    value.model === "automation-result" &&
    value.excludeFromContext === true &&
    value.aurotroneModelPlacement === "pending"
  );
}

export function readBackgroundResultPlacement(
  entry: unknown,
): BackgroundResultPlacement | undefined {
  const value = asOptionalRecord(entry);
  if (value?.type !== "custom" || value.customType !== BACKGROUND_RESULT_PLACEMENT_CUSTOM_TYPE) {
    return undefined;
  }
  const invalid = (reason: string) =>
    new Error(
      `Invalid background result placement marker: ${reason}${typeof value.id === "string" ? ` (entry ${value.id})` : ""}`,
    );
  const data = asOptionalRecord(value.data);
  if (!data) {
    throw invalid("no data");
  }
  if (data.afterEntryId !== null && typeof data.afterEntryId !== "string") {
    throw invalid(
      `afterEntryId is ${data.afterEntryId === undefined ? "missing" : typeof data.afterEntryId}, not a string or null`,
    );
  }
  if (
    !Array.isArray(data.resultEntryIds) ||
    data.resultEntryIds.length === 0 ||
    !data.resultEntryIds.every((id): id is string => typeof id === "string" && id.length > 0)
  ) {
    throw invalid("resultEntryIds is not a non-empty list of ids");
  }
  return { afterEntryId: data.afterEntryId, resultEntryIds: data.resultEntryIds };
}

export function projectPlacedBackgroundResultMessage(message: AgentMessage): AgentMessage {
  if (!isPendingBackgroundResultMessage(message)) {
    throw new Error("Background result placement references an unavailable pending artifact");
  }
  const {
    excludeFromContext: _excluded,
    aurotroneModelPlacement: _placement,
    ...projected
  } = message;
  return projected;
}
