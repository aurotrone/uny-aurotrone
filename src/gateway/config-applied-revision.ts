import type { AurotroneConfig } from "../config/types.aurotrone.js";
import type { GatewayReloadPlan } from "./config-reload-plan.js";

type AppliedCallback = (
  plan: GatewayReloadPlan,
  nextConfig: AurotroneConfig,
) => void | Promise<void>;

export function createConfigAppliedRevisionTracker(options: {
  onConfigApplied?: AppliedCallback;
  onRevisionApplied?: (hash: string) => void;
}) {
  let pending: { plan: GatewayReloadPlan; hash: string } | null = null;
  const flush = async (currentConfig: AurotroneConfig) => {
    const owner = pending;
    if (!owner) {
      return;
    }
    await options.onConfigApplied?.(owner.plan, currentConfig);
    options.onRevisionApplied?.(owner.hash);
    if (pending === owner) {
      pending = null;
    }
  };
  return {
    defer: (plan: GatewayReloadPlan, hash: string) => {
      pending = { plan, hash };
    },
    flush,
    apply: async (plan: GatewayReloadPlan, config: AurotroneConfig, hash: string) => {
      if (pending?.plan === plan) {
        await flush(config);
        return;
      }
      await options.onConfigApplied?.(plan, config);
      options.onRevisionApplied?.(hash);
    },
  };
}
