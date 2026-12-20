import type { StreamFn } from "aurotrone/plugin-sdk/agent-core";
import type { ProviderWrapStreamFnContext } from "aurotrone/plugin-sdk/plugin-entry";
import { buildProviderStreamFamilyHooks } from "aurotrone/plugin-sdk/provider-stream-family";

const responses = buildProviderStreamFamilyHooks("opencode-responses");

export function wrapOpencodeProviderStream(ctx: ProviderWrapStreamFnContext): StreamFn {
  return responses.wrapStreamFn!(ctx)!;
}
