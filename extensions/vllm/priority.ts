import type { StreamFn } from "aurotrone/plugin-sdk/agent-core";
import type { ProviderWrapStreamFnContext } from "aurotrone/plugin-sdk/plugin-entry";
import { normalizeProviderId } from "aurotrone/plugin-sdk/provider-model-metadata";
import { wrapProviderPayloadHook } from "aurotrone/plugin-sdk/provider-stream-shared";
import { asOptionalObjectRecord } from "aurotrone/plugin-sdk/string-coerce-runtime";

export function wrapVllmPriorityStream(ctx: ProviderWrapStreamFnContext): StreamFn | undefined {
  const underlying = ctx.streamFn;
  if (
    !underlying ||
    normalizeProviderId(ctx.provider) !== "vllm" ||
    ctx.modelParams?.priorityScheduling !== true
  ) {
    return underlying;
  }
  const priority =
    ctx.modelCallUrgency === "foreground" ? -100 : ctx.modelCallUrgency === "background" ? 100 : 0;
  const wrapped: StreamFn = (model, context, options) => {
    if (
      normalizeProviderId(model.provider) !== "vllm" ||
      model.id !== ctx.modelId ||
      (ctx.sourceApi ?? model.api) !== "openai-completions"
    ) {
      return underlying(model, context, options);
    }
    return underlying(model, context, {
      ...options,
      onPayload: wrapProviderPayloadHook(options?.onPayload, (payload, replacement) => {
        const result = replacement ?? payload;
        const body = asOptionalObjectRecord(result);
        if (body) {
          body.priority = priority;
        }
        return result;
      }),
    });
  };
  return Object.assign(wrapped, { preservesGenericCompatibility: true });
}
