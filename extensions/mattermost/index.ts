import {
  defineBundledChannelEntry,
  loadBundledEntryExportSync,
} from "aurotrone/plugin-sdk/channel-entry-contract";
import type { AurotronePluginApi } from "aurotrone/plugin-sdk/channel-entry-contract";

function registerSlashCommandRoute(api: AurotronePluginApi): void {
  const register = loadBundledEntryExportSync<(api: AurotronePluginApi) => void>(import.meta.url, {
    specifier: "./slash-route-api.js",
    exportName: "registerSlashCommandRoute",
  });
  register(api);
}

export default defineBundledChannelEntry({
  id: "mattermost",
  name: "Mattermost",
  description: "Mattermost channel plugin",
  importMetaUrl: import.meta.url,
  plugin: {
    specifier: "./channel-plugin-api.js",
    exportName: "mattermostPlugin",
  },
  secrets: {
    specifier: "./secret-contract-api.js",
    exportName: "channelSecrets",
  },
  runtime: {
    specifier: "./runtime-api.js",
    exportName: "setMattermostRuntime",
  },
  registerFull(api) {
    registerSlashCommandRoute(api);
  },
});
