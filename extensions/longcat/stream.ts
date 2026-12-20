import type { ProviderWrapStreamFnContext } from "aurotrone/plugin-sdk/plugin-entry";
import { createPayloadPatchStreamWrapper } from "aurotrone/plugin-sdk/provider-stream-shared";

export function createLongCatThinkingWrapper(
  baseStreamFn: ProviderWrapStreamFnContext["streamFn"],
  thinkingLevel: ProviderWrapStreamFnContext["thinkingLevel"],
): NonNullable<ProviderWrapStreamFnContext["streamFn"]> {
  return createPayloadPatchStreamWrapper(
    baseStreamFn,
    ({ payload }) => {
      payload.thinking = { type: thinkingLevel === "off" ? "disabled" : "enabled" };
      delete payload.reasoning_effort;
    },
    {
      shouldPatch: ({ model }) =>
        model.api === "openai-completions" && model.provider === "longcat",
    },
  );
}
