import type { ProviderModelProfileClassesContext } from "aurotrone/plugin-sdk/plugin-entry";

const GPT5_PROMPT_CLASS = "aurotrone:gpt-5-prompt";

export function resolveModelProfileClasses(ctx: ProviderModelProfileClassesContext) {
  // Venice lists GPT-5.6 Sol under an opaque ID. Share the GPT-5 prompt
  // without inheriting OpenAI transport defaults or rewriting the wire ID.
  if (
    ctx.provider !== "venice" ||
    ctx.runtime !== "embedded" ||
    ctx.modelId !== "openai-gpt-56-sol" ||
    ctx.classes.includes(GPT5_PROMPT_CLASS)
  ) {
    return undefined;
  }
  return [...ctx.classes, GPT5_PROMPT_CLASS];
}
