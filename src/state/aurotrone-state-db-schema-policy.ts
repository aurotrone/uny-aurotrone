import { AsyncLocalStorage } from "node:async_hooks";
import { realpathSync } from "node:fs";
import { isPromiseLike } from "@aurotrone/normalization-core/promise-like";
import { hasErrnoCode } from "../infra/errno.js";
import type { EngineConnection } from "../infra/sql-connection.js";
import { normalizeDatabasePath } from "../infra/sqlite-worker-identity.js";
import { resolveGlobalSingleton } from "../shared/global-singleton.js";
import { resolveDatabasePath } from "./aurotrone-state-db.paths.js";

type ExistingSchemaScope = { path: string; canonicalPath: string; active: boolean };
const schemaPolicies = resolveGlobalSingleton(
  Symbol.for("aurotrone.stateDatabaseSchemaPolicies"),
  () => ({
    scopes: new AsyncLocalStorage<ExistingSchemaScope>(),
    existingDatabases: new WeakMap<EngineConnection, string>(),
    hasAdmittedExistingDatabase: false,
  }),
);

function canonicalPath(pathname: string): string {
  const resolved = resolveDatabasePath({ path: pathname });
  try {
    return normalizeDatabasePath(realpathSync.native(resolved));
  } catch (error) {
    if (hasErrnoCode(error, "ENOENT")) {
      return resolved;
    }
    throw error;
  }
}

export function withExistingAurotroneStateSchema<T>(
  options: { path: string },
  run: () => Promise<T>,
): Promise<T>;
export function withExistingAurotroneStateSchema<T>(options: { path: string }, run: () => T): T;
export function withExistingAurotroneStateSchema<T>(
  options: { path: string },
  run: () => T | Promise<T>,
): T | Promise<T> {
  getExistingAurotroneStateSchemaPath();
  const parent = schemaPolicies.scopes.getStore();
  const scope = {
    path: resolveDatabasePath(options),
    canonicalPath: canonicalPath(options.path),
    active: true,
  };
  if (parent && parent.canonicalPath !== scope.canonicalPath) {
    throw new Error("Existing shared-state schema admission cannot change its database path.");
  }
  try {
    const result = schemaPolicies.scopes.run(scope, run);
    if (isPromiseLike<T>(result)) {
      return Promise.resolve(result).finally(() => {
        scope.active = false;
      });
    }
    scope.active = false;
    return result;
  } catch (error) {
    scope.active = false;
    throw error;
  }
}

function assertSchemaScopeActive(scope: ExistingSchemaScope | undefined): void {
  if (scope && !scope.active) {
    throw new Error("Existing shared-state schema admission has ended.");
  }
}

export function getExistingAurotroneStateSchemaPath(): string | undefined {
  const scope = schemaPolicies.scopes.getStore();
  assertSchemaScopeActive(scope);
  return scope?.path;
}

export function captureAurotroneStateSchemaReadAdmission(pathname: string) {
  const scope = schemaPolicies.scopes.getStore();
  if (!scope) {
    return undefined;
  }
  isExistingAurotroneStateSchema(pathname);
  return {
    path: scope.path,
    isCurrent: () => scope.active,
    assertCurrent: () => assertSchemaScopeActive(scope),
  };
}

export function isExistingAurotroneStateSchema(
  pathname: string,
  database?: EngineConnection,
): boolean {
  const scopedPath = getExistingAurotroneStateSchemaPath();
  const scope = schemaPolicies.scopes.getStore();
  const admittedPath = database && schemaPolicies.existingDatabases.get(database);
  if (!scope && !admittedPath) {
    return false;
  }
  const resolvedPath = resolveDatabasePath({ path: pathname });
  const existing =
    scopedPath !== undefined &&
    (scopedPath === resolvedPath ||
      scope?.canonicalPath === resolvedPath ||
      scope?.canonicalPath === canonicalPath(resolvedPath));
  if (scopedPath && !existing) {
    throw new Error(
      `Existing shared-state schema admission is bound to ${scopedPath}, not ${pathname}.`,
    );
  }
  if (admittedPath && (!existing || admittedPath !== scope?.canonicalPath)) {
    throw new Error(
      `Shared-state database ${pathname} was admitted without schema repair; close its existing handle before ordinary admission.`,
    );
  }
  return existing;
}

export function recordExistingAurotroneStateSchemaDatabase(
  database: EngineConnection,
  pathname: string,
): void {
  const scope = schemaPolicies.scopes.getStore();
  if (!scope || !isExistingAurotroneStateSchema(pathname, database)) {
    throw new Error("Existing shared-state schema admission requires its active path scope.");
  }
  schemaPolicies.existingDatabases.set(database, scope.canonicalPath);
  schemaPolicies.hasAdmittedExistingDatabase = true;
}

export function assertExistingAurotroneStateSchemaCacheAdmission(
  pathname: string,
  cache: {
    cachedDatabases: ReadonlyMap<string, { db: EngineConnection }>;
    retainedDatabaseHandles: ReadonlyMap<EngineConnection, { db: EngineConnection }>;
  },
): void {
  const scopedPath = getExistingAurotroneStateSchemaPath();
  if (!schemaPolicies.hasAdmittedExistingDatabase) {
    return;
  }
  const scope = schemaPolicies.scopes.getStore();
  const requested = scope ? resolveDatabasePath({ path: pathname }) : undefined;
  let resolved =
    scope && (scopedPath === requested || scope.canonicalPath === requested)
      ? scope.canonicalPath
      : undefined;
  for (const databases of [cache.cachedDatabases, cache.retainedDatabaseHandles]) {
    for (const { db } of databases.values()) {
      const admittedPath = schemaPolicies.existingDatabases.get(db);
      if (admittedPath && db.isOpen) {
        resolved ??= canonicalPath(pathname);
        if (admittedPath === resolved) {
          isExistingAurotroneStateSchema(pathname, db);
        }
      }
    }
  }
}

export function assertAurotroneStateSchemaRepairAllowed(pathname: string): void {
  if (isExistingAurotroneStateSchema(pathname)) {
    throw new Error(
      `Shared-state schema repair is owned by the existing installation at ${pathname}; run aurotrone doctor --fix with that installation. The managed node retries automatically.`,
    );
  }
}
