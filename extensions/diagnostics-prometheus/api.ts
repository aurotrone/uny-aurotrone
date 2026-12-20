export type {
  DiagnosticEventMetadata,
  DiagnosticEventPayload,
} from "aurotrone/plugin-sdk/diagnostic-runtime";
export { isInternalDiagnosticEventMetadata } from "aurotrone/plugin-sdk/diagnostic-runtime";
export {
  emptyPluginConfigSchema,
  type AurotronePluginApi,
  type AurotronePluginHttpRouteHandler,
  type AurotronePluginService,
  type AurotronePluginServiceContext,
} from "aurotrone/plugin-sdk/plugin-entry";
export { redactSensitiveText } from "aurotrone/plugin-sdk/logging-core";

type PluginMetricsListener = Parameters<
  NonNullable<
    NonNullable<
      import("aurotrone/plugin-sdk/plugin-entry").AurotronePluginServiceContext["internalDiagnostics"]
    >["onPluginMetrics"]
  >
>[0];
export type PluginMetricFamily = Parameters<PluginMetricsListener["record"]>[0];
