import type { sendDurableMessageBatch } from "aurotrone/plugin-sdk/channel-outbound";
import { withAurotroneTestState } from "aurotrone/plugin-sdk/test-state";

export async function withDurableGoogleChatTransport(
  label: string,
  run: (send: typeof sendDurableMessageBatch) => Promise<void>,
) {
  await withAurotroneTestState({ label, layout: "state-only" }, async () => {
    const [
      { sendDurableMessageBatch },
      { createTestRegistry, withPluginRuntimeRegistryScope },
      { googlechatPlugin },
    ] = await Promise.all([
      import("aurotrone/plugin-sdk/channel-outbound"),
      import("aurotrone/plugin-sdk/channel-test-helpers"),
      import("../api.js"),
    ]);
    await withPluginRuntimeRegistryScope(
      createTestRegistry([{ pluginId: "googlechat", plugin: googlechatPlugin, source: "test" }]),
      () => run(sendDurableMessageBatch),
    );
  });
}
