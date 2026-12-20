import type {
  AurotronePluginApi,
  ProviderWrapStreamFnContext,
} from "aurotrone/plugin-sdk/plugin-entry";
import { buildProviderToolCompatFamilyHooks } from "aurotrone/plugin-sdk/provider-tools";
import { llamaAppProviderDiscovery } from "../provider-discovery.js";
import { LLAMA_APP_SERVER } from "./external-server/defaults.js";
import { createLlamaServerAuthMethod } from "./external-server/registration.js";

export function registerLlamaAppProvider(api: AurotronePluginApi): void {
  const wrapStream =
    (ctx: ProviderWrapStreamFnContext) =>
    async (...args: Parameters<NonNullable<typeof ctx.streamFn>>) => {
      const { wrapLlamaServerStream } = await import("./external-server/stream.js");
      return wrapLlamaServerStream(ctx, LLAMA_APP_SERVER)(...args);
    };
  api.registerProvider({
    ...llamaAppProviderDiscovery,
    auth: [createLlamaServerAuthMethod(LLAMA_APP_SERVER)],
    prepareDynamicModel: async (ctx) =>
      (await import("./external-server/provider.js")).prepareLlamaServerDynamicModel(
        ctx,
        LLAMA_APP_SERVER,
      ),
    wrapSimpleCompletionStreamFn: wrapStream,
    resolveRequestOutputTokens: (_model, _options, transportLimit) => transportLimit,
    wrapStreamFn: wrapStream,
    ...buildProviderToolCompatFamilyHooks("llamacpp-gbnf"),
    wizard: {
      modelPicker: {
        label: "Llama",
        hint: "Connect to Llama (llama.app) at http://127.0.0.1:9931",
        methodId: "existing-server",
      },
    },
  });
}
