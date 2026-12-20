import { registerNodeSqliteDisposeCallback } from "../infra/kysely-sync-cache-state.js";
import { sqlPublicationAnchor, type EngineConnection } from "../infra/sql-connection.js";
import { runSqliteReadOperationSync } from "../infra/sqlite-schema-facts.js";
import { normalizeAgentId } from "../routing/session-key.js";
import { resolveGlobalSingleton } from "../shared/global-singleton.js";
import { isArtifactPreservingStateRead } from "./artifact-preserving-state-reads.js";
import {
  getAurotroneAgentDatabaseIfOpen,
  retainAgentDatabase,
} from "./aurotrone-agent-db-borrower.js";
import type {
  AurotroneAgentDatabase,
  AurotroneAgentDatabaseOptions,
} from "./aurotrone-agent-db-contract.js";
import {
  createAurotroneAgentDatabaseClaim,
  type AurotroneAgentDatabaseClaim,
} from "./aurotrone-agent-db-identity.js";
import {
  openAurotroneAgentDatabaseReadOnly,
  readAurotroneAgentDatabase,
  readAurotroneAgentDatabaseSnapshot,
  withFreshAurotroneAgentDatabaseReadOnly,
  type AurotroneAgentDatabaseReadOnlyResult,
  type AurotroneAgentReadOnlyDatabase,
} from "./aurotrone-agent-db-readonly-open.js";
import {
  getMatchingAurotroneAgentDatabaseReadOnlyScope,
  retainCachedAurotroneAgentDatabaseReadOnly,
  withScopedAurotroneAgentDatabaseReadOnly,
  type AurotroneAgentDatabaseReadOnlyBehavior,
  AurotroneAgentDatabaseReadOnlyScope,
} from "./aurotrone-agent-db-readonly-scope.js";
import {
  isIncognitoAurotroneAgentSqlitePath,
  resolveAurotroneAgentSqlitePath,
} from "./aurotrone-agent-db.paths.js";

const companions = resolveGlobalSingleton(
  Symbol.for("aurotrone.agentDatabaseReadOnlyCompanions"),
  () => new WeakMap<EngineConnection, AurotroneAgentDatabaseReadOnlyScope>(),
);

export {
  openAurotroneAgentDatabaseReadOnly,
  type AurotroneAgentReadOnlyDatabase,
} from "./aurotrone-agent-db-readonly-open.js";

function findOpenAgentDatabase(
  options: AurotroneAgentDatabaseOptions,
): AurotroneAgentDatabase | undefined {
  try {
    return getAurotroneAgentDatabaseIfOpen(options);
  } catch {
    return undefined;
  }
}

export function retainAurotroneAgentDatabaseReadOnly(
  options: AurotroneAgentDatabaseOptions,
):
  | { found: true; database: AurotroneAgentReadOnlyDatabase; claim: AurotroneAgentDatabaseClaim }
  | { found: false; reason: "database-missing" | "schema-missing" } {
  const agentId = normalizeAgentId(options.agentId);
  const pathname = resolveAurotroneAgentSqlitePath({ ...options, agentId });
  if (isArtifactPreservingStateRead("agent", pathname)) {
    const inspected = openAurotroneAgentDatabaseReadOnly(options);
    return inspected.found
      ? {
          found: true,
          database: inspected.database,
          claim: createAurotroneAgentDatabaseClaim(inspected.database, inspected.database.close),
        }
      : inspected;
  }
  const scoped = getMatchingAurotroneAgentDatabaseReadOnlyScope(agentId, pathname);
  if (scoped) {
    return scoped.retain({ ...options, agentId, path: pathname });
  }
  const opened = findOpenAgentDatabase(options);
  if (opened && !opened.db.isTransaction) {
    return {
      found: true,
      database: opened,
      claim: createAurotroneAgentDatabaseClaim(opened, retainAgentDatabase(opened.db)),
    };
  }
  return retainCachedAurotroneAgentDatabaseReadOnly({ ...options, agentId, path: pathname });
}

export function withAurotroneAgentDatabaseReadOnly<T>(
  operation: (database: AurotroneAgentReadOnlyDatabase) => T,
  options: AurotroneAgentDatabaseOptions,
  behavior: AurotroneAgentDatabaseReadOnlyBehavior = {},
): AurotroneAgentDatabaseReadOnlyResult<T> {
  const agentId = normalizeAgentId(options.agentId);
  const pathname = resolveAurotroneAgentSqlitePath({ ...options, agentId });
  if (isArtifactPreservingStateRead("agent", pathname)) {
    return withFreshAurotroneAgentDatabaseReadOnly(operation, options, behavior);
  }
  if (isIncognitoAurotroneAgentSqlitePath(pathname, { agentId, env: options.env })) {
    return { found: false, reason: "database-missing" };
  }
  if (!behavior.allowExtension) {
    const scoped = getMatchingAurotroneAgentDatabaseReadOnlyScope(agentId, pathname);
    if (scoped) {
      return scoped.read(operation, { ...options, agentId, path: pathname }, behavior);
    }
  }
  const processOpened = behavior.allowExtension
    ? undefined
    : findOpenAgentDatabase({ ...options, agentId });
  if (processOpened?.db.isTransaction) {
    const companionOptions = { ...options, agentId };
    let scope = companions.get(processOpened.db);
    if (!scope) {
      scope = new AurotroneAgentDatabaseReadOnlyScope(true);
      const owned = scope;
      registerNodeSqliteDisposeCallback(sqlPublicationAnchor(processOpened.db), () =>
        owned.close(),
      );
      companions.set(processOpened.db, scope);
    }
    const owned = scope;
    return owned.run({ agentId: processOpened.agentId, path: processOpened.path }, () =>
      owned.read(operation, companionOptions, behavior),
    );
  }
  if (!processOpened) {
    return withScopedAurotroneAgentDatabaseReadOnly(
      operation,
      { ...options, agentId, path: pathname },
      behavior,
    );
  }
  if (behavior.snapshot) {
    return readAurotroneAgentDatabaseSnapshot(processOpened, operation);
  }
  return runSqliteReadOperationSync(processOpened.db, () =>
    readAurotroneAgentDatabase(processOpened, operation),
  );
}
