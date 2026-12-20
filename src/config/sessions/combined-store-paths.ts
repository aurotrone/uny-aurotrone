import fs from "node:fs";
import { expectDefined } from "@aurotrone/normalization-core";
import { resolveRequiredHomeDir, resolveUserPath } from "../../infra/home-dir.js";
import { getPluginRuntimeGatewayRequestScope } from "../../plugins/runtime/gateway-request-scope.js";
import { isDeeplyFrozenPlainData } from "../../shared/immutable-data.js";
import { getAgentDatabaseStartupAdmission } from "../../state/agent-database-startup.js";
import {
  createRetainedAgentDatabaseMatcher,
  createRetainedAgentDatabaseMatcherFromSnapshot,
} from "../../state/agent-deletion-discovery.js";
import { getPreparedAgentDeletionDiscovery } from "../../state/agent-deletion-journal-status.js";
import { AUROTRONE_AGENT_SCHEMA_VERSION } from "../../state/aurotrone-agent-db-contract.js";
import {
  listAurotroneRegisteredAgentDatabases,
  readAurotroneAgentDatabaseRegistryToken,
} from "../../state/aurotrone-agent-db.js";
import { createAurotroneAgentDatabasePathMatcher } from "../../state/aurotrone-agent-db.paths.js";
import { resolveAurotroneStateSqlitePath } from "../../state/aurotrone-state-db.paths.js";
import { resolveSessionStoreCompatibilityAgentId } from "../legacy.default-agent-owner.js";
import { resolveStateDir } from "../state-dir.js";
import type { AurotroneConfig } from "../types.aurotrone.js";
import type { GatewaySessionStoreDiscovery } from "./combined-store.types.js";
import { resolveSessionStorePathCore } from "./paths.js";
import { resolveUnsuffixedSqliteTargetFromSessionStorePath } from "./session-sqlite-target-paths.js";
import { resolvePersistedSessionStoreOwner } from "./session-store-owner.js";
import {
  resolveConfiguredAgentDatabaseCandidatePaths,
  resolveConfiguredAgentDatabaseTargets,
  type SessionStoreTarget,
} from "./targets.js";

const configuredAdmissionPaths = new WeakMap<
  AurotroneConfig,
  {
    admission: ReturnType<typeof getAgentDatabaseStartupAdmission>;
    registryToken: symbol;
    context: string;
    paths: ReadonlySet<string>;
  }
>();

export function createGatewayConfiguredDatabaseMatcher(
  cfg: AurotroneConfig,
  env: NodeJS.ProcessEnv,
) {
  const admission = getAgentDatabaseStartupAdmission();
  const registryToken = readAurotroneAgentDatabaseRegistryToken({ env });
  const context = JSON.stringify([
    resolveStateDir(env),
    resolveRequiredHomeDir(env),
    resolveUserPath("."),
  ]);
  const cached = isDeeplyFrozenPlainData(cfg) ? configuredAdmissionPaths.get(cfg) : undefined;
  const paths =
    cached &&
    cached.admission === admission &&
    cached.registryToken === registryToken &&
    cached.context === context
      ? cached.paths
      : new Set(resolveConfiguredAgentDatabaseCandidatePaths(cfg, { env }));
  if (paths !== cached?.paths && isDeeplyFrozenPlainData(cfg)) {
    configuredAdmissionPaths.set(cfg, { admission, registryToken, context, paths });
  }
  let physical: { key: (pathname: string) => string; paths: Set<string> } | undefined;
  const candidates = paths.values();
  return (pathname: string): boolean => {
    if (paths.has(pathname)) {
      return true;
    }
    if (!fs.statSync(pathname, { throwIfNoEntry: false })) {
      return false;
    }
    physical ??= {
      key: createAurotroneAgentDatabasePathMatcher().createIndex(),
      paths: new Set(),
    };
    const requestedKey = physical.key(pathname);
    if (physical.paths.has(requestedKey)) {
      return true;
    }
    for (const candidate of candidates) {
      try {
        if (!fs.statSync(candidate, { throwIfNoEntry: false })) {
          continue;
        }
        const candidateKey = physical.key(candidate);
        physical.paths.add(candidateKey);
        if (candidateKey === requestedKey) {
          return true;
        }
      } catch {}
    }
    return false;
  };
}

export function storeTargetKey(target: SessionStoreTarget): string {
  return `${target.agentId}\0${target.storePath}`;
}

export function isStorePathTemplate(store?: string): boolean {
  return typeof store === "string" && store.includes("{agentId}");
}

export function resolveCombinedStorePath(paths: string[], storeConfig?: string): string {
  return paths.length === 1
    ? expectDefined(paths[0], "store path at 0")
    : typeof storeConfig === "string" && storeConfig.trim()
      ? storeConfig.trim()
      : "(multiple)";
}

export function resolveCombinedDatabasePath(
  targets: readonly SessionStoreTarget[],
  physicalTargets: ReadonlyMap<string, SessionStoreTarget>,
): string {
  const paths = [
    ...new Set(
      targets.map(
        (target) =>
          expectDefined(physicalTargets.get(storeTargetKey(target)), "physical store").storePath,
      ),
    ),
  ];
  return paths.length === 1 ? expectDefined(paths[0], "database path at 0") : "(multiple)";
}

function discoveryReadOptions(discovery?: GatewaySessionStoreDiscovery) {
  return discovery
    ? {
        env: discovery.env,
        readCandidates: discovery.readCandidates,
        registeredDatabases: (discovery.snapshot?.registeredAgentDatabases ?? []).filter(
          (entry) => entry.schemaVersion >= AUROTRONE_AGENT_SCHEMA_VERSION,
        ),
      }
    : {};
}

export function gatewayDiscoveryReadOptions(
  cfg: AurotroneConfig,
  discovery?: GatewaySessionStoreDiscovery,
) {
  const excluded = createGatewayRetainedStoreMatcher(cfg, discovery);
  const unavailable = discovery?.recoveryExclusions;
  return {
    ...discoveryReadOptions(discovery),
    excludeTarget: (target: SessionStoreTarget) => {
      const databasePath = resolveUnsuffixedSqliteTargetFromSessionStorePath(target.storePath).path;
      return (
        unavailable?.agentIds.includes(target.agentId) === true ||
        unavailable?.storePaths.includes(target.storePath) === true ||
        unavailable?.databasePaths.includes(databasePath) === true ||
        Boolean(excluded(databasePath, target.agentId))
      );
    },
  };
}

export function resolveSharedStoreRowOwner(
  cfg: AurotroneConfig,
  selected: SessionStoreTarget,
  sharedStorePaths: ReadonlySet<string>,
  env?: NodeJS.ProcessEnv,
): { agentId: string; target: SessionStoreTarget } | undefined {
  const configuredPath = resolveSessionStorePathCore(cfg.session?.store, {
    agentId: resolveSessionStoreCompatibilityAgentId(cfg),
    env,
  });
  if (!sharedStorePaths.has(configuredPath)) {
    return undefined;
  }
  const persistedOwner = resolvePersistedSessionStoreOwner(cfg);
  return persistedOwner.kind === "configured"
    ? { agentId: persistedOwner.agentId, target: selected }
    : undefined;
}

export function createGatewayRetainedStoreMatcher(
  cfg: AurotroneConfig,
  discovery?: GatewaySessionStoreDiscovery,
) {
  const readOptions = discoveryReadOptions(discovery);
  const env = readOptions.env ?? process.env;
  const readConfiguredTargets: Parameters<typeof createRetainedAgentDatabaseMatcher>[1] = (
    excludeTarget,
  ) =>
    resolveConfiguredAgentDatabaseTargets(cfg, {
      env,
      ...readOptions,
      excludeTarget: (target) =>
        excludeTarget(
          resolveUnsuffixedSqliteTargetFromSessionStorePath(target.storePath).path,
          target.agentId,
        ),
    });
  const prepared = discovery
    ? undefined
    : getPreparedAgentDeletionDiscovery(resolveAurotroneStateSqlitePath(env));
  const snapshot =
    discovery?.snapshot ??
    (prepared && {
      retainedDeletions: prepared,
      registeredAgentDatabases: listAurotroneRegisteredAgentDatabases({ env }),
    });
  if (!discovery && !snapshot && getPluginRuntimeGatewayRequestScope()) {
    throw new Error(
      "Session discovery requires worker preparation; await the asynchronous session store loader.",
    );
  }
  return discovery || snapshot
    ? createRetainedAgentDatabaseMatcherFromSnapshot(
        env,
        readConfiguredTargets,
        snapshot,
        "database",
        "runtime-discovery",
      )
    : createRetainedAgentDatabaseMatcher(
        env,
        readConfiguredTargets,
        "database",
        "runtime-discovery",
      );
}
