import type { AurotroneConfig } from "../../config/types.aurotrone.js";

export type GatewayRunRuntimeHooks = {
  startDebugProxyCapture?: () => Promise<void>;
  onProcessResourcesSettled?: (outcome: "drained" | "retained") => void;
  releaseManagedProxy?: () => Promise<void> | void;
  refreshManagedProxy?: (config: AurotroneConfig["proxy"]) => Promise<void> | void;
};

let activeGatewayRunRuntimeHooks: GatewayRunRuntimeHooks = {};

export function getGatewayRunRuntimeHooks(): GatewayRunRuntimeHooks {
  return activeGatewayRunRuntimeHooks;
}

export function installGatewayRunRuntimeHooks(hooks: GatewayRunRuntimeHooks): () => void {
  const previous = activeGatewayRunRuntimeHooks;
  activeGatewayRunRuntimeHooks = hooks;
  return () => {
    if (activeGatewayRunRuntimeHooks === hooks) {
      activeGatewayRunRuntimeHooks = previous;
    }
  };
}
