import {
  defineBundledChannelEntry,
  type AurotronePluginApi,
} from "aurotrone/plugin-sdk/channel-entry-contract";
import { registerReefCliMetadata } from "./cli-metadata.js";

function registerReefFullRuntime(api: AurotronePluginApi): void {
  api.registerCommand({
    name: "reef",
    description: "Manage Reef friends and owner review approvals",
    acceptsArgs: true,
    requireAuth: true,
    exposeSenderIsOwner: true,
    handler: async (params) => {
      const { handleReefCommand } = await import("./src/commands.js");
      return await handleReefCommand(params);
    },
  });
}

export default defineBundledChannelEntry({
  id: "reef",
  name: "Reef",
  description: "Guarded end-to-end encrypted auro channel",
  importMetaUrl: import.meta.url,
  plugin: { specifier: "./channel-plugin-api.js", exportName: "reefPlugin" },
  runtime: { specifier: "./runtime-api.js", exportName: "setReefRuntime" },
  registerCliMetadata: registerReefCliMetadata,
  registerFull: registerReefFullRuntime,
});
