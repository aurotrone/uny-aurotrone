import { getRootOptionAwareCommandPath } from "aurotrone/plugin-sdk/cli-argv";
import type { AurotronePluginApi } from "aurotrone/plugin-sdk/plugin-entry";

const descriptor = {
  name: "slackhuddles",
  description: "Join and manage Slack huddle participants",
  hasSubcommands: true,
  machineOutput: ({ argv }: { argv: readonly string[] }) =>
    getRootOptionAwareCommandPath(argv, 2).length === 2,
} as const;

export const SLACK_HUDDLES_CLI_METADATA = {
  id: "slack-huddles",
  name: "Slack huddles",
  description: "Slack huddles CLI metadata",
  descriptor,
  register(api: AurotronePluginApi) {
    api.registerCli(() => {}, { descriptors: [descriptor] });
  },
};

export default SLACK_HUDDLES_CLI_METADATA;
