import type { WorkboardChange } from "@aurotrone/workboard-contract";
import type { AurotronePluginService } from "../api.js";
import type { WorkboardStore } from "./store.js";

export function createWorkboardChangeEventService(
  store: Pick<WorkboardStore, "ready" | "onChange" | "announceChangeEpoch">,
): AurotronePluginService & { stop: () => Promise<void> } {
  return {
    id: "workboard-change-events",
    async start(ctx) {
      const gatewayEvents = ctx.gatewayEvents;
      if (!gatewayEvents || store.onChange) {
        return;
      }
      await store.ready();
      store.onChange = (change: WorkboardChange) => {
        gatewayEvents.emit("changed", change, {
          scope: "operator.read",
        });
      };
      store.announceChangeEpoch();
    },
    async stop() {
      store.onChange = undefined;
    },
  };
}
