import type { AurotronePluginApi } from "./plugin-api.types.js";
import type { AurotronePluginConfigSchema } from "./plugin-config-schema.types.js";
import type { PluginKind } from "./plugin-kind.types.js";
import type {
  AurotronePluginReloadRegistration,
  AurotronePluginSecurityAuditCollector,
} from "./plugin-registration.types.js";
import type { AurotronePluginNodeHostCommand } from "./types.node-host.js";

export type AurotronePluginDefinition = {
  id?: string;
  name?: string;
  description?: string;
  version?: string;
  /**
   * @deprecated Declare exclusive plugin kind in `aurotrone.plugin.json` via
   * manifest `kind`. Runtime-exported `kind` is kept as a compatibility
   * fallback for older plugins and may require loading plugin runtime on
   * metadata-only command paths.
   */
  kind?: PluginKind | PluginKind[];
  configSchema?: AurotronePluginConfigSchema;
  reload?: AurotronePluginReloadRegistration;
  nodeHostCommands?: AurotronePluginNodeHostCommand[];
  securityAuditCollectors?: AurotronePluginSecurityAuditCollector[];
  register?: (api: AurotronePluginApi) => void;
};

export type AurotronePluginModule = AurotronePluginDefinition | ((api: AurotronePluginApi) => void);
