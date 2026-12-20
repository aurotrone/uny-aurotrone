import { createLazyRuntimeModule } from "aurotrone/plugin-sdk/lazy-runtime";
import { definePluginEntry } from "aurotrone/plugin-sdk/plugin-entry";
import { getPreparedPluginSecretInput } from "aurotrone/plugin-sdk/secret-input-runtime";
import manifest from "./aurotrone.plugin.json" with { type: "json" };

const loadRuntime = createLazyRuntimeModule(() => import("./src/runtime.js"));
const credential = () => getPreparedPluginSecretInput("subq", "apiKey").value;

export default definePluginEntry({
  id: "subq",
  name: "SubQ",
  description: manifest.description,
  configSchema: { jsonSchema: manifest.configSchema },
  register(api) {
    api.registerDecisionProvider({
      id: "subq",
      contractVersion: 1,
      isReady: () => Boolean(credential()),
      async evaluate(batch, context) {
        context.signal.throwIfAborted();
        const { evaluate } = await loadRuntime();
        context.signal.throwIfAborted();
        const apiKey = credential();
        if (!apiKey) {
          return { status: "unavailable", reason: "credentials-unavailable" };
        }
        return evaluate(batch, context, apiKey);
      },
    });
  },
});
