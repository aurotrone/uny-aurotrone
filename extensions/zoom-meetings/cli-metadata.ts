import { getRootOptionAwareCommandPath } from "aurotrone/plugin-sdk/cli-argv";
import type { AurotronePluginApi } from "aurotrone/plugin-sdk/plugin-entry";

const descriptor = {
  name: "zoommeetings",
  description: "Join and manage Zoom meeting guests",
  hasSubcommands: true,
  machineOutput: ({ argv }: { argv: readonly string[] }) =>
    getRootOptionAwareCommandPath(argv, 2).length === 2,
} as const;

export const ZOOM_MEETINGS_CLI_METADATA = {
  id: "zoom-meetings",
  name: "Zoom meetings",
  description: "Zoom meetings CLI metadata",
  descriptor,
  register(api: AurotronePluginApi) {
    api.registerCli(() => {}, { descriptors: [descriptor] });
  },
};

export default ZOOM_MEETINGS_CLI_METADATA;
