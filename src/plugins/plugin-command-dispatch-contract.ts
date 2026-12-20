export const PLUGIN_COMMAND_DISPATCH: unique symbol = Symbol.for(
  "aurotrone.pluginCommandDispatch",
) as never;

export type PluginCommandReplyOptions = Readonly<{
  [PLUGIN_COMMAND_DISPATCH]?: Readonly<{ kind: "plugin" | "non-plugin" }>;
}>;
