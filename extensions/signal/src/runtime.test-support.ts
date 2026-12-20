import type { PluginRuntime } from "aurotrone/plugin-sdk/core";
import { createPluginRuntimeStore } from "aurotrone/plugin-sdk/runtime-store";

const { clearRuntime } = createPluginRuntimeStore<PluginRuntime>({
  pluginId: "signal",
  errorMessage: "Signal runtime not initialized",
});

export function clearSignalRuntimeForTest(): void {
  clearRuntime();
}
