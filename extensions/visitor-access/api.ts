import type { AurotronePluginApi } from "aurotrone/plugin-sdk/plugin-entry";

export {
  buildPluginConfigSchema,
  definePluginEntry,
  type AnyAgentTool,
  type AurotronePluginApi,
  type AurotronePluginToolContext,
  type PluginLogger,
} from "aurotrone/plugin-sdk/plugin-entry";
export type { PluginStateKeyedStore } from "aurotrone/plugin-sdk/plugin-state-runtime";
export { createPluginRuntimeStore, type PluginRuntime } from "aurotrone/plugin-sdk/runtime-store";

export type PluginGatewayAccessAuthority = NonNullable<
  ReturnType<Parameters<AurotronePluginApi["registerGatewayAccessPolicy"]>[0]["authorize"]>
>;

export type VisitorGrantLifetime = Parameters<
  Extract<
    Parameters<AurotronePluginApi["registerGatewayAccessPolicy"]>[0],
    { version: 2 }
  >["bindLifetime"]
>[0];

export type VisitorGrantStopOutcome = Awaited<ReturnType<VisitorGrantLifetime["terminateGrant"]>>;
