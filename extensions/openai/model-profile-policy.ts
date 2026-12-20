import type {
  ProviderModelProfileClassesContext,
  ProviderModelProfileExtraParamsContext,
} from "aurotrone/plugin-sdk/plugin-entry";

const GPT5_PROMPT_CLASS = "aurotrone:gpt-5-prompt";
const OPENAI_GPT5_CLASS = "aurotrone:openai-gpt-5";
const OPENAI_CLASS = "aurotrone:openai";

export function resolveModelProfileClasses(ctx: ProviderModelProfileClassesContext) {
  const major = ctx.provider === "openai" && /^gpt-(\d+)(?:[.-]|$)/i.exec(ctx.modelId)?.[1];
  if (!major || Number(major) < 5) {
    return undefined;
  }
  return [
    ...ctx.classes.filter((value) => value !== GPT5_PROMPT_CLASS),
    major === "5" ? OPENAI_GPT5_CLASS : OPENAI_CLASS,
  ];
}

export function prepareModelProfileExtraParams(ctx: ProviderModelProfileExtraParamsContext) {
  const params = { ...ctx.extraParams };
  const entries = [
    ["parallel_tool_calls", "parallelToolCalls", ctx.defaults?.tools?.parallelCalls],
    ["text_verbosity", "textVerbosity", ctx.defaults?.generation?.verbosity],
  ] as const;
  for (const [canonical, alias, value] of entries) {
    if (value !== undefined && !Object.hasOwn(params, canonical) && !Object.hasOwn(params, alias)) {
      params[canonical] = value;
    }
  }
  return params;
}
