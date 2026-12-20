import type { AurotroneConfig } from "../../config/types.aurotrone.js";

export function fixedStoreOwnershipConfig(storePath: string, owned = true): AurotroneConfig {
  return {
    session: { scope: "global", store: storePath },
    agents: {
      ownership: "explicit",
      ...(owned ? { defaults: { sessionStore: { agentId: "ops" } } } : {}),
      entries: { ops: {}, research: {} },
    },
  };
}
