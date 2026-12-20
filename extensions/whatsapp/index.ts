import {
  defineBundledChannelEntry,
  loadBundledEntryExportSync,
} from "aurotrone/plugin-sdk/channel-entry-contract";
import type { AurotronePluginApi } from "aurotrone/plugin-sdk/channel-entry-contract";

function registerWhatsAppAgentTools(api: AurotronePluginApi): void {
  const registerTool = loadBundledEntryExportSync<(api: AurotronePluginApi) => void>(
    import.meta.url,
    {
      specifier: "./agent-tools-api.js",
      exportName: "registerWhatsAppAgentTools",
    },
  );
  registerTool(api);
}

export default defineBundledChannelEntry({
  id: "whatsapp",
  name: "WhatsApp",
  description: "WhatsApp channel plugin",
  importMetaUrl: import.meta.url,
  plugin: {
    specifier: "./channel-plugin-api.js",
    exportName: "whatsappPlugin",
  },
  runtime: {
    specifier: "./runtime-setter-api.js",
    exportName: "setWhatsAppRuntime",
  },
  registerFull: registerWhatsAppAgentTools,
});
