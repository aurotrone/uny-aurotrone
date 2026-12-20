import type { ModelCatalogEntry, ModelCatalogSnapshot } from "../agents/model-catalog.types.js";
import type { AurotroneConfig } from "../config/types.aurotrone.js";
import type { ProviderThinkingRegistry } from "../plugins/provider-thinking.types.js";

export type PreparedGatewayModelCatalog = {
  entries: ModelCatalogEntry[];
  routeVariants?: ModelCatalogEntry[];
  pluginRegistry?: ProviderThinkingRegistry;
};

export type PreparedGatewayModelCatalogReadResult = PromiseSettledResult<
  PreparedGatewayModelCatalog | undefined
>;

export type GatewayModelCatalogSnapshot = ModelCatalogSnapshot & {
  agentId: string;
  agentDir: string;
  catalogComplete: boolean;
  workspaceDir: string;
  config: AurotroneConfig;
};
