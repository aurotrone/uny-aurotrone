import { AsyncLocalStorage } from "node:async_hooks";
import { normalizeAgentId } from "@aurotrone/normalization-core/agent-id";
import { beginPostgresReadOnlyTransaction } from "../infra/postgres-sync/transaction.js";
import { registerProcessExitCleanup } from "../infra/process-exit-cleanup.js";
import { isPostgresSqlConnection, type EngineConnection } from "../infra/sql-connection.js";
import { SQLITE_IDLE_HANDLE_TTL_MS } from "../infra/sqlite-handle-lifecycle.js";
import { runSqliteReadOperationSync } from "../infra/sqlite-schema-facts.js";
import { createSubsystemLogger } from "../logging/subsystem.js";
import { runInDetachedAsyncContext } from "../shared/detached-async-context.js";
import { resolveGlobalSingleton } from "../shared/global-singleton.js";
import type { AurotroneAgentDatabaseOptions } from "./aurotrone-agent-db-contract.js";
import {
  createAurotroneAgentDatabaseClaim,
  isAurotroneAgentDatabasePathCurrent,
  findAurotroneAgentDatabaseIdentity,
} from "./aurotrone-agent-db-identity.js";
import {
  openAurotroneAgentDatabaseReadOnly,
  readAurotroneAgentDatabase,
  readAurotroneAgentDatabaseSnapshot,
  withFreshAurotroneAgentDatabaseReadOnly,
  type AurotroneAgentDatabaseReadOnlyResult,
  type AurotroneAgentReadOnlyDatabase,
  type AurotroneAgentReadOnlyDatabaseHandle,
} from "./aurotrone-agent-db-readonly-open.js";
import { registerAurotroneAgentDatabaseSyncResource } from "./aurotrone-agent-db-resources.js";
import { assertAgentDatabaseTerminalOpenAllowed } from "./aurotrone-agent-db-terminal.js";
import {
  adoptAurotroneAgentDatabaseValidation,
  getAurotroneAgentDatabaseValidation,
  type AurotroneAgentDatabaseReadValidation,
} from "./aurotrone-agent-db-validation-cache.js";
import { describeAgentDatabaseValidationMismatch } from "./aurotrone-agent-db-validation-facts.js";
import { observeAurotroneDatabaseMaintenanceResource } from "./aurotrone-state-db-async-lifecycle.js";

export type AurotroneAgentDatabaseReadOnlyBehavior = {
  allowExtension?: boolean;
  snapshot?: boolean;
};

type ReadTarget = AurotroneAgentDatabaseOptions & { agentId: string; path: string };
type ReadScopeTarget = {
  agentId: string;
  path: string;
  validation?: AurotroneAgentDatabaseReadValidation;
  assertSourceCurrent?: () => void;
};
type SnapshotHold = { database?: AurotroneAgentReadOnlyDatabaseHandle; end?: () => void };
const readOnlyScope = resolveGlobalSingleton(
  Symbol.for("aurotrone.agentDatabaseReadOnlyScopeStorage"),
  () =>
    new AsyncLocalStorage<{
      scope: AurotroneAgentDatabaseReadOnlyScope;
      target: ReadScopeTarget;
    }>(),
);
const log = createSubsystemLogger("state/agent-db");
type ReadOnlyScopes = {
  paths: Map<string, AurotroneAgentDatabaseReadOnlyScope>;
  active: Set<AurotroneAgentDatabaseReadOnlyScope>;
  unregisterExit?: () => void;
};
const retainedScopes = resolveGlobalSingleton<ReadOnlyScopes>(
  Symbol.for("aurotrone.agentDatabaseReadOnlyScopes"),
  () => ({ paths: new Map(), active: new Set() }),
);

export class AurotroneAgentDatabaseReadOnlyScope {
  private database?: AurotroneAgentReadOnlyDatabaseHandle;
  private retainedValidation?: AurotroneAgentDatabaseReadValidation;
  private target?: ReadScopeTarget;
  private idleTimer?: ReturnType<typeof setTimeout>;
  private unregisterResource?: () => void;
  private borrowers = 0;
  private snapshotHold?: SnapshotHold;

  constructor(private readonly cached = false) {}

  get hasRetainedConnection(): boolean {
    return this.database !== undefined;
  }

  invalidateProjection(
    databaseIdentity: string,
    invalidate: (database: EngineConnection) => void,
  ): void {
    if (
      this.database &&
      findAurotroneAgentDatabaseIdentity(this.database)?.identity === databaseIdentity
    ) {
      invalidate(this.database.db);
    }
  }

  closeIfIdle(): void {
    if (this.borrowers === 0 && (!this.database?.db.isOpen || !this.database.db.isTransaction)) {
      this.discardConnection();
    }
  }

  close(): void {
    clearTimeout(this.idleTimer);
    this.idleTimer = undefined;
    this.database?.close();
    this.database = undefined;
    this.retainedValidation = undefined;
    this.borrowers = 0;
    if (this.target && retainedScopes.paths.get(this.target.path) === this) {
      retainedScopes.paths.delete(this.target.path);
    }
    this.target = undefined;
    this.unregisterResource?.();
    this.unregisterResource = undefined;
    retainedScopes.active.delete(this);
    if (retainedScopes.active.size === 0) {
      retainedScopes.unregisterExit?.();
      retainedScopes.unregisterExit = undefined;
    }
  }

  private discardConnection(): void {
    const target = this.target;
    this.close();
    if (!this.cached) {
      this.target = target;
    }
  }

  private touch(): void {
    if (!this.database) {
      return;
    }
    if (this.idleTimer) {
      this.idleTimer.refresh();
      return;
    }
    this.idleTimer = runInDetachedAsyncContext(() =>
      setTimeout(() => {
        this.idleTimer = undefined;
        try {
          this.closeIfIdle();
        } catch (error) {
          log.warn("Idle agent read-only database cleanup failed", {
            path: this.database?.path,
            error,
          });
        } finally {
          this.touch();
        }
      }, SQLITE_IDLE_HANDLE_TTL_MS),
    );
    this.idleTimer.unref();
  }

  run<T>(target: ReadScopeTarget, operation: () => T): T {
    if (this.target?.agentId !== target.agentId || this.target.path !== target.path) {
      this.close();
    }
    this.target = target;
    return readOnlyScope.run({ scope: this, target }, operation);
  }

  matches(agentId: string, pathname: string): boolean {
    return this.target?.agentId === agentId && this.target.path === pathname;
  }

  private requestTarget(): ReadScopeTarget | undefined {
    const request = readOnlyScope.getStore();
    return request?.scope === this && this.matches(request.target.agentId, request.target.path)
      ? request.target
      : this.target;
  }

  async runInSnapshot<T>(operation: () => Promise<T>): Promise<T> {
    const hold: SnapshotHold = {};
    this.snapshotHold = hold;
    try {
      return await operation();
    } finally {
      this.snapshotHold = undefined;
      this.endSnapshotHold(hold);
    }
  }

  private endSnapshotHold(hold: SnapshotHold): void {
    const { database, end } = hold;
    hold.database = hold.end = undefined;
    if (database) {
      end?.();
      this.releaseBorrow(database);
    }
  }

  private acquire(options: AurotroneAgentDatabaseOptions) {
    const finish = (database: AurotroneAgentReadOnlyDatabaseHandle) => {
      const requestedAgentId = normalizeAgentId(options.agentId);
      if (database.agentId !== requestedAgentId) {
        throw new Error(
          `Aurotrone agent database ${database.path} belongs to agent ${database.agentId}; requested agent ${requestedAgentId}.`,
        );
      }
      observeAurotroneDatabaseMaintenanceResource(this.unregisterResource);
      this.touch();
      return { found: true, database } as const;
    };
    if (
      this.database &&
      ((this.retainedValidation &&
        Atomics.load(new Int32Array(this.retainedValidation.valid), 0) !== 1) ||
        !isAurotroneAgentDatabasePathCurrent(this.database))
    ) {
      this.discardConnection();
    }
    if (this.database) {
      assertAgentDatabaseTerminalOpenAllowed(this.database.path);
    }
    if (!this.database) {
      const opened = openAurotroneAgentDatabaseReadOnly(options);
      if (!opened.found) {
        this.discardConnection();
        return opened;
      }
      this.database = opened.database;
      this.target = { ...this.target, agentId: this.database.agentId, path: this.database.path };
      try {
        this.unregisterResource = registerAurotroneAgentDatabaseSyncResource({
          agentId: this.target.agentId,
          path: this.target.path,
          revoke: () => this.close(),
          close: () => this.close(),
        });
        retainedScopes.active.add(this);
        if (this.cached) {
          retainedScopes.paths.set(this.database.path, this);
        }
        retainedScopes.unregisterExit ??= registerProcessExitCleanup(() => {
          for (const scope of retainedScopes.active) {
            scope.close();
          }
        });
      } catch (error) {
        this.discardConnection();
        throw error;
      }
    }
    const database = this.database;
    const validation = this.requestTarget()?.validation;
    if (validation && !adoptAurotroneAgentDatabaseValidation(database, validation)) {
      throw new Error(
        `Session reader validation does not match its current physical owner: ${describeAgentDatabaseValidationMismatch(database, validation)}`,
      );
    }
    this.retainedValidation ??= getAurotroneAgentDatabaseValidation(database);
    return finish(database);
  }

  private releaseBorrow(database: AurotroneAgentReadOnlyDatabaseHandle): void {
    if (this.database !== database) {
      return;
    }
    this.borrowers--;
    if (this.borrowers === 0 && isPostgresSqlConnection(database.db)) {
      database.db.releaseIdleTransport();
    }
    if (
      this.cached &&
      this.borrowers === 0 &&
      this.database &&
      (!this.database.db.isOpen || this.database.db.isTransaction)
    ) {
      this.discardConnection();
    } else {
      this.touch();
    }
  }

  retain(options: AurotroneAgentDatabaseOptions) {
    this.requestTarget()?.assertSourceCurrent?.();
    const opened =
      this.database?.db.isOpen && this.database.db.isTransaction
        ? openAurotroneAgentDatabaseReadOnly(options)
        : this.acquire(options);
    if (!opened.found) {
      return opened;
    }
    const { database } = opened;
    const shared = database === this.database;
    if (shared) {
      this.borrowers++;
    }
    return {
      found: true,
      database,
      claim: createAurotroneAgentDatabaseClaim(database, () => {
        if (shared) {
          this.releaseBorrow(database);
        } else {
          database.close();
        }
      }),
    } as const;
  }

  read<T>(
    operation: (database: AurotroneAgentReadOnlyDatabase) => T,
    options: AurotroneAgentDatabaseOptions,
    behavior: AurotroneAgentDatabaseReadOnlyBehavior = {},
  ): AurotroneAgentDatabaseReadOnlyResult<T> {
    this.requestTarget()?.assertSourceCurrent?.();
    const hold = this.snapshotHold;
    if (
      this.database?.db.isOpen &&
      this.database.db.isTransaction &&
      hold?.database !== this.database
    ) {
      return withFreshAurotroneAgentDatabaseReadOnly(operation, options, behavior);
    }
    const opened = this.acquire(options);
    if (!opened.found) {
      return opened;
    }
    const { database } = opened;
    this.borrowers++;
    try {
      if (hold && hold.database !== database && isPostgresSqlConnection(database.db)) {
        this.endSnapshotHold(hold);
        hold.end = beginPostgresReadOnlyTransaction(database.db);
        hold.database = database;
        this.borrowers++;
      }
      return behavior.snapshot
        ? readAurotroneAgentDatabaseSnapshot(database, operation)
        : runSqliteReadOperationSync(database.db, () =>
            readAurotroneAgentDatabase(database, operation),
          );
    } catch (error) {
      if (hold?.database === database) {
        this.endSnapshotHold(hold);
      }
      if (this.cached && this.borrowers === 1) {
        this.discardConnection();
      }
      throw error;
    } finally {
      this.releaseBorrow(database);
    }
  }
}

function cachedScope(options: ReadTarget): AurotroneAgentDatabaseReadOnlyScope {
  let scope = retainedScopes.paths.get(options.path);
  if (!scope) {
    scope = new AurotroneAgentDatabaseReadOnlyScope(true);
    scope.run(options, () => {});
    retainedScopes.paths.set(options.path, scope);
  }
  return scope;
}

export function invalidateAurotroneAgentReadOnlyProjections(
  databaseIdentity: string,
  invalidate: (database: EngineConnection) => void,
): void {
  for (const scope of retainedScopes.active) {
    scope.invalidateProjection(databaseIdentity, invalidate);
  }
}

export function closeIdleAurotroneAgentDatabaseReadOnly(pathname: string): void {
  retainedScopes.paths.get(pathname)?.closeIfIdle();
}

export function getMatchingAurotroneAgentDatabaseReadOnlyScope(
  agentId: string,
  pathname: string,
): AurotroneAgentDatabaseReadOnlyScope | undefined {
  const scope = readOnlyScope.getStore()?.scope;
  return scope?.matches(agentId, pathname) ? scope : undefined;
}

export function retainCachedAurotroneAgentDatabaseReadOnly(options: ReadTarget) {
  return (
    getMatchingAurotroneAgentDatabaseReadOnlyScope(options.agentId, options.path) ??
    cachedScope(options)
  ).retain(options);
}

export function runInScopedAurotroneAgentReadSnapshot<T>(operation: () => Promise<T>): Promise<T> {
  return readOnlyScope.getStore()?.scope.runInSnapshot(operation) ?? operation();
}

export function withScopedAurotroneAgentDatabaseReadOnly<T>(
  operation: (database: AurotroneAgentReadOnlyDatabase) => T,
  options: ReadTarget,
  behavior: AurotroneAgentDatabaseReadOnlyBehavior = {},
): AurotroneAgentDatabaseReadOnlyResult<T> {
  if (behavior.allowExtension) {
    return withFreshAurotroneAgentDatabaseReadOnly(operation, options, behavior);
  }
  return (
    getMatchingAurotroneAgentDatabaseReadOnlyScope(options.agentId, options.path) ??
    cachedScope(options)
  ).read(operation, options, behavior);
}
