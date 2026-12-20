import { getRootOptionAwareCommandPath } from "aurotrone/plugin-sdk/cli-argv";
import type { AurotronePluginApi } from "aurotrone/plugin-sdk/plugin-entry";

const descriptor = {
  name: "teamsmeetings",
  description: "Join and manage Microsoft Teams meeting guests",
  hasSubcommands: true,
  machineOutput: ({ argv }: { argv: readonly string[] }) =>
    getRootOptionAwareCommandPath(argv, 2).length === 2,
} as const;

export const TEAMS_MEETINGS_CLI_METADATA = {
  id: "teams-meetings",
  name: "Microsoft Teams meetings",
  description: "Microsoft Teams meetings CLI metadata",
  descriptor,
  register(api: AurotronePluginApi) {
    api.registerCli(() => {}, { descriptors: [descriptor] });
  },
};

export default TEAMS_MEETINGS_CLI_METADATA;
