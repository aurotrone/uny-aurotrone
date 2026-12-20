import { resolveGlobalMap } from "../../shared/global-singleton.js";
import {
  registerAurotroneStateDatabaseAsyncResource,
  registerAurotroneStatePathCacheInvalidation,
} from "../../state/aurotrone-state-db-cache.js";
import type { AurotroneStateWorkerContext } from "../../state/aurotrone-state-worker-context.types.js";
import type {
  ChannelIngressFailedHealth,
  ChannelIngressPressureSnapshot,
} from "./ingress-queue-read-contract.js";

type HealthCache = {
  path: string;
  failed?: ChannelIngressFailedHealth[];
  pressure?: ChannelIngressPressureSnapshot & { readAtMs: number };
};

const caches = resolveGlobalMap<string, HealthCache>(
  Symbol.for("aurotrone.channelIngressHealth"),
  "close-and-restart",
);

registerAurotroneStateDatabaseAsyncResource({
  async close() {
    caches.clear();
  },
});

registerAurotroneStatePathCacheInvalidation(caches);

export function channelIngressHealthCache(context: AurotroneStateWorkerContext): HealthCache {
  const { coordinationKey, identity } = context.admission;
  let cache = caches.get(coordinationKey);
  if (!cache) {
    cache = { path: identity.canonicalPath };
    caches.set(coordinationKey, cache);
  }
  return cache;
}

export function invalidateChannelIngressHealth(context: AurotroneStateWorkerContext): void {
  caches.delete(context.admission.coordinationKey);
}
