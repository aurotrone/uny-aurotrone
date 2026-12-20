import { normalizeOptionalString } from "@aurotrone/normalization-core/string-coerce";
import { gatewayDiscoveryReadOptions } from "../config/sessions/combined-store-paths.js";
import { listSessionEntriesReadOnly } from "../config/sessions/session-accessor.sqlite-entry-list.read.js";
import { resolveSqliteReadScope } from "../config/sessions/session-accessor.sqlite-read-scope.js";
import { toDatabaseOptions } from "../config/sessions/session-accessor.sqlite-scope-helpers.js";
import { resolveAllAgentSessionStoreTargetsSync } from "../config/sessions/targets.js";
import type { AurotroneConfig } from "../config/types.aurotrone.js";
import { readAgentDatabaseDeletionSnapshot } from "../state/agent-deletion-journal.read.js";
import { resolveAurotroneAgentSqlitePath } from "../state/aurotrone-agent-db.paths.js";
import type { SessionGroupMembershipSnapshot } from "./session-group-catalog.types.js";
import type { SessionMutationTarget } from "./session-mutation-authorization-error.js";

export function readSessionGroupMembership(
  cfg: AurotroneConfig,
  env: NodeJS.ProcessEnv,
): SessionGroupMembershipSnapshot {
  const stores = resolveAllAgentSessionStoreTargetsSync(
    cfg,
    gatewayDiscoveryReadOptions(cfg, {
      env,
      snapshot: readAgentDatabaseDeletionSnapshot(env, "runtime-discovery"),
    }),
  ).map((target) => {
    const resolved = resolveSqliteReadScope({ ...target, env });
    const options = toDatabaseOptions(resolved);
    return { agentId: target.agentId, storePath: resolveAurotroneAgentSqlitePath(options) };
  });
  const groups = new Map<string, SessionMutationTarget[]>();
  for (const store of stores) {
    for (const { sessionKey, entry } of listSessionEntriesReadOnly({
      ...store,
      env,
      projection: "list",
      clone: false,
    })) {
      const name = normalizeOptionalString(entry.category);
      if (name) {
        const members = groups.get(name) ?? [];
        members.push({ sessionKey, agentId: store.agentId });
        groups.set(name, members);
      }
    }
  }
  return { stores, groups: [...groups] };
}
