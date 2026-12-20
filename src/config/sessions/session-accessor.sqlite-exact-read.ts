import { err, ok, type Result } from "@aurotrone/normalization-core/result";
import { sqlitePrimaryResultCode } from "../../infra/sqlite-error-diagnostics.js";
import { assertTransactionUsable } from "../../infra/sqlite-transaction.js";
import { parseAgentSessionKey } from "../../routing/session-key.js";
import type { AurotroneAgentDatabase } from "../../state/aurotrone-agent-db-contract.js";
import {
  isAurotroneAgentDatabasePathCurrent,
  readAurotroneAgentDatabaseIdentity,
} from "../../state/aurotrone-agent-db-identity.js";
import {
  classifyAurotroneAgentDatabaseReadError,
  isAurotroneAgentDatabaseReadOpenFailure,
} from "../../state/aurotrone-agent-db-read-error.js";
import { AurotroneAgentDatabaseReadOnlyScope } from "../../state/aurotrone-agent-db-readonly-scope.js";
import { withAurotroneAgentDatabaseReadOnly } from "../../state/aurotrone-agent-db-readonly.js";
import { resolveAurotroneAgentSqlitePath } from "../../state/aurotrone-agent-db.paths.js";
import {
  captureMemoryExactSessionReader,
  assertMemoryExactReadSource,
} from "./session-accessor.memory-exact-read.js";
import type {
  ExactSessionEntry,
  SessionAccessScope,
  SessionTranscriptReadScope,
} from "./session-accessor.sqlite-contract.js";
import {
  readSessionEntryByIdInDatabase,
  readSessionKeyBySessionIdInDatabase,
  readExactSessionEntryRow,
  readSessionEntrySelectionInDatabase,
} from "./session-accessor.sqlite-entry-read.js";
import {
  resolveSqliteScope,
  resolveSqliteTranscriptReadScope,
} from "./session-accessor.sqlite-read-scope.js";
import { toDatabaseOptions } from "./session-accessor.sqlite-scope-helpers.js";
import type { SessionEntryListScope, SessionEntryReadScope } from "./session-accessor.types.js";
import { getSessionActorStorageBinding } from "./session-actor-storage-binding.js";
import {
  assertCanonicalSqliteSessionKeysCurrent,
  readWithCanonicalSessionReaderContinuation,
  type CanonicalSessionReaderContinuation,
} from "./session-canonical-key.js";
import { SessionCanonicalKeyMigrationRequiredError } from "./session-canonical-row.js";
import { assertCapturedSessionEntryReadSource } from "./session-entry-read-source.js";
import type {
  CapturedSessionEntryReadSource,
  SessionEntryReadSource,
} from "./session-entry-read-source.types.js";
import type { InternalSessionEntry as SessionEntry } from "./types.js";

export function loadSessionEntryReadOnly(scope: SessionEntryReadScope): SessionEntry | undefined {
  return resolveSessionEntryReadOnly(scope, { projection: scope.projection }).existing;
}

export function withSessionEntryReadOnlyScope<T>(
  scope: Pick<SessionEntryListScope, "agentId" | "defaultAgentId" | "env" | "storePath">,
  operation: () => T,
): T {
  if (getSessionActorStorageBinding(scope)) {
    return operation();
  }
  const options = toDatabaseOptions(resolveSqliteScope({ ...scope, sessionKey: "" }));
  const reader = new AurotroneAgentDatabaseReadOnlyScope();
  try {
    return reader.run(
      { agentId: options.agentId, path: resolveAurotroneAgentSqlitePath(options) },
      operation,
    );
  } finally {
    reader.close();
  }
}

export function resolveSessionKeyBySessionId(
  scope: Pick<SessionTranscriptReadScope, "agentId" | "env" | "sessionId" | "storePath">,
): string | undefined {
  const memory = getSessionActorStorageBinding(scope);
  if (memory) {
    return memory.actor.storage!.readCurrent(
      { type: "session.entry.readById", input: { sessionId: scope.sessionId } },
      memory.authority,
    )?.sessionKey;
  }
  const resolved = resolveSqliteTranscriptReadScope(scope);
  const result = withAurotroneAgentDatabaseReadOnly(
    (database) => readSessionKeyBySessionIdInDatabase(database, resolved.sessionId),
    toDatabaseOptions(resolved),
  );
  return result.found ? result.value : undefined;
}

type ResolvedSqliteSessionEntry = {
  existing: SessionEntry | undefined;
  legacyKeys: string[];
  normalizedKey: string;
};

type SessionEntryFactReader = (
  database: Pick<AurotroneAgentDatabase, "agentId" | "db" | "path">,
  sessionKey: string,
  projection: SessionEntryReadScope["projection"],
) => SessionEntry | undefined;

export function loadSessionEntryReadOnlyInScope(
  scope: SessionEntryReadScope & { databaseAgentId: string },
): SessionEntry | undefined {
  return resolveSessionEntryReadOnly(scope, {
    databaseAgentId: scope.databaseAgentId,
    projection: scope.projection,
  }).existing;
}

export type SessionEntryResolutionOptions = {
  readOnly?: boolean;
  keyFormat?: "agent-qualified";
  allowCanonicalMove?: boolean;
  databaseAgentId?: string;
  projection?: SessionEntryReadScope["projection"];
  continuation?: CanonicalSessionReaderContinuation;
  onReadSource?: (source: CapturedSessionEntryReadSource) => void;
  onReadError?: (error: unknown, database: AurotroneAgentDatabase["db"]) => never;
  readFacts?: SessionEntryFactReader;
  capturedDatabase?: Parameters<SessionEntryFactReader>[0];
};

export function resolveSessionEntryWithDatabase(
  scope: SessionAccessScope,
  options: SessionEntryResolutionOptions,
  readDatabase: typeof withAurotroneAgentDatabaseReadOnly,
): ResolvedSqliteSessionEntry {
  const memory = captureMemoryExactSessionReader({
    ...scope,
    agentId: options.databaseAgentId ?? scope.agentId,
  });
  if (memory) {
    const normalizedKey = scope.sessionKey.trim();
    const existing = memory.read(normalizedKey, options.readOnly ? options.projection : "full");
    if (memory.source) {
      options.onReadSource?.(memory.source);
    }
    return { existing, legacyKeys: [], normalizedKey };
  }
  const resolved =
    options.databaseAgentId && scope.storePath
      ? {
          ...resolveSqliteScope({
            ...scope,
            agentId:
              scope.agentId ??
              parseAgentSessionKey(scope.sessionKey)?.agentId ??
              options.databaseAgentId,
            storePath: undefined,
          }),
          path: scope.storePath,
          databaseAgentId: options.databaseAgentId,
        }
      : resolveSqliteScope(scope);
  if (options.databaseAgentId) {
    resolved.databaseAgentId = options.databaseAgentId;
  }
  const read = (
    database: Pick<AurotroneAgentDatabase, "agentId" | "db" | "path">,
  ): ResolvedSqliteSessionEntry => {
    let selected: { entry: SessionEntry | null; row: { session_key: string } } | undefined;
    let failure: { error: unknown } | undefined;
    if (options.onReadError && !options.readFacts) {
      try {
        assertCanonicalSqliteSessionKeysCurrent(database);
      } catch (error) {
        if (!(error instanceof SessionCanonicalKeyMigrationRequiredError)) {
          throw error;
        }
        failure = { error };
      }
    }
    if (!failure) {
      try {
        const projection = options.readOnly ? options.projection : "full";
        if (options.readFacts) {
          const entry = options.readFacts(database, resolved.sessionKey, projection);
          selected = entry ? { entry, row: { session_key: resolved.sessionKey } } : undefined;
        } else {
          selected = readSessionEntrySelectionInDatabase(
            database,
            resolved.agentId,
            resolved.sessionKey,
            {
              keyFormat: options.keyFormat,
              allowCanonicalMove: options.allowCanonicalMove,
              projection,
            },
          );
        }
      } catch (error) {
        if (!options.onReadError) {
          throw error;
        }
        failure = { error };
      }
    }
    if (options.onReadSource) {
      const source = readAurotroneAgentDatabaseIdentity(database);
      if (!isAurotroneAgentDatabasePathCurrent(database)) {
        throw new Error("Session database physical identity changed during read");
      }
      options.onReadSource({
        agentId: database.agentId,
        path: database.path,
        databaseIdentity: source.identity,
        databaseBirthtime: source.birthtime,
      });
    }
    if (failure) {
      options.onReadError!(failure.error, database.db);
    }
    return {
      existing: selected?.entry ?? undefined,
      legacyKeys: [],
      normalizedKey: selected?.row.session_key ?? resolved.sessionKey,
    };
  };
  let readOperation = read;
  if (options.readOnly) {
    readOperation = (database: Parameters<SessionEntryFactReader>[0]) =>
      options.readFacts
        ? read(database)
        : readWithCanonicalSessionReaderContinuation(database, options.continuation, () =>
            read(database),
          );
    if (options.capturedDatabase) {
      return readOperation(options.capturedDatabase);
    }
  }
  const result = readDatabase(readOperation, toDatabaseOptions(resolved));
  return result.found
    ? result.value
    : { existing: undefined, legacyKeys: [], normalizedKey: resolved.sessionKey };
}

export function resolveSessionEntryReadOnly(
  scope: SessionAccessScope,
  options: Omit<SessionEntryResolutionOptions, "readOnly"> = {},
): ResolvedSqliteSessionEntry {
  return resolveSessionEntryWithDatabase(
    scope,
    { ...options, readOnly: true },
    withAurotroneAgentDatabaseReadOnly,
  );
}

class SessionEntryDataReadError extends Error {
  readonly readError: unknown;

  constructor(
    readError: unknown,
    readonly database: AurotroneAgentDatabase["db"],
  ) {
    const classified =
      sqlitePrimaryResultCode(readError) === 1
        ? classifyAurotroneAgentDatabaseReadError(database, readError)
        : readError;
    super("Session entry data read failed", { cause: classified });
    this.readError = classified;
  }

  assertSettled(): void {
    assertTransactionUsable(this.database);
    if (this.database.isOpen && this.database.isTransaction) {
      throw this.readError;
    }
  }
}

export function loadSessionEntryReadOnlyResultInScope(
  scope: SessionEntryReadScope & { databaseAgentId?: string },
  continuation?: CanonicalSessionReaderContinuation,
  onReadSource?: (source: CapturedSessionEntryReadSource) => void,
  readFacts?: SessionEntryFactReader,
  capturedDatabase?: Parameters<SessionEntryFactReader>[0],
): Result<SessionEntry | undefined, unknown> {
  try {
    return ok(
      resolveSessionEntryReadOnly(scope, {
        databaseAgentId: scope.databaseAgentId,
        projection: scope.projection,
        continuation,
        onReadSource,
        readFacts,
        capturedDatabase,
        onReadError(error, database) {
          throw new SessionEntryDataReadError(error, database);
        },
      }).existing,
    );
  } catch (error) {
    if (error instanceof SessionEntryDataReadError) {
      error.assertSettled();
      return err(error.readError);
    }
    if (isAurotroneAgentDatabaseReadOpenFailure(error)) {
      return err(error);
    }
    throw error;
  }
}

type PhysicalSessionEntryReadScope = {
  env?: NodeJS.ProcessEnv;
  readSource: SessionEntryReadSource;
  projection?: SessionEntryReadScope["projection"];
};

export type SessionEntryCandidatesScope = (
  | (Omit<SessionEntryReadScope, "sessionKey" | "projection"> & { readOnly: boolean })
  | (Omit<PhysicalSessionEntryReadScope, "projection"> & { readOnly: true })
) & {
  sessionKeys: readonly string[];
  projection?: SessionEntryReadScope["projection"];
  onReadSource?: (source: CapturedSessionEntryReadSource) => void;
  expectedSource?: CapturedSessionEntryReadSource;
};

export function readExactSessionEntryCandidatesWithDatabase(
  scope: SessionEntryCandidatesScope,
  readDatabase: typeof withAurotroneAgentDatabaseReadOnly,
): ExactSessionEntry[] {
  const sessionKeys = scope.sessionKeys.map((key) => key.trim()).filter(Boolean);
  const [sessionKey] = sessionKeys;
  if (!sessionKey) {
    return [];
  }
  const memory = captureMemoryExactSessionReader(
    "readSource" in scope
      ? { agentId: scope.readSource.agentId, storePath: scope.readSource.path, sessionKey }
      : { ...scope, sessionKey },
  );
  if (memory) {
    assertMemoryExactReadSource(scope.expectedSource, memory.source);
    const entries = sessionKeys.flatMap((key) => {
      const entry = memory.read(key, scope.projection);
      if (!entry) {
        return [];
      }
      return [{ sessionKey: key, entry }];
    });
    if (memory.source) {
      scope.onReadSource?.(memory.source);
    }
    return entries;
  }
  const options =
    "readSource" in scope
      ? {
          agentId: scope.readSource.agentId,
          path: scope.readSource.path,
          ...(scope.env ? { env: scope.env } : {}),
        }
      : toDatabaseOptions(resolveSqliteScope({ ...scope, sessionKey }));
  const read = (database: Pick<AurotroneAgentDatabase, "agentId" | "path" | "db">) => {
    const physical = readAurotroneAgentDatabaseIdentity(database);
    if (scope.expectedSource) {
      assertCapturedSessionEntryReadSource(scope.expectedSource, database);
    }
    const projection = scope.projection;
    const entries = sessionKeys.flatMap((key) => {
      const entry = readExactSessionEntryRow(database, key, projection, "canonical")?.entry;
      return entry ? [{ sessionKey: key, entry }] : [];
    });
    scope.onReadSource?.({
      agentId: database.agentId,
      path: database.path,
      databaseIdentity: physical.identity,
      databaseBirthtime: physical.birthtime,
    });
    return entries;
  };
  const result = readDatabase(read, options);
  return result.found ? result.value : [];
}

export function loadExactSessionEntryCandidatesReadOnly(
  scope: SessionEntryCandidatesScope & { readOnly: true },
): ExactSessionEntry[] {
  return readExactSessionEntryCandidatesWithDatabase(scope, withAurotroneAgentDatabaseReadOnly);
}

export function loadSessionEntryByIdReadOnly(
  scope: Omit<SessionEntryReadScope, "sessionKey"> & {
    sessionId: string;
    orderBy?: "updatedAt";
  },
): ExactSessionEntry | undefined {
  const memory = captureMemoryExactSessionReader(scope);
  if (memory) {
    const entries = memory
      .entries("list")
      .toSorted(
        (left, right) =>
          (scope.orderBy === "updatedAt" ? right.entry.updatedAt - left.entry.updatedAt : 0) ||
          (left.sessionKey < right.sessionKey ? -1 : left.sessionKey > right.sessionKey ? 1 : 0),
      );
    const selected =
      (scope.orderBy
        ? undefined
        : entries.find(({ entry }) => entry.sessionId === scope.sessionId)) ??
      entries.find(({ entry }) => entry.sessionId.trim() === scope.sessionId);
    if (!selected) {
      return undefined;
    }
    const entry = memory.read(selected.sessionKey, scope.projection);
    return entry ? { sessionKey: selected.sessionKey, entry } : undefined;
  }
  const resolved = resolveSqliteScope({ ...scope, sessionKey: "" });
  const result = withAurotroneAgentDatabaseReadOnly(
    (database) => readSessionEntryByIdInDatabase(database, scope),
    toDatabaseOptions(resolved),
  );
  return result.found ? result.value : undefined;
}

export function loadExactSessionEntryReadOnly(
  scope: SessionEntryReadScope,
): ExactSessionEntry | undefined {
  return loadExactSessionEntryCandidatesReadOnly({
    ...scope,
    sessionKeys: [scope.sessionKey],
    readOnly: true,
  })[0];
}

export function loadExactSessionEntryFromStoreReadOnly(
  scope: SessionEntryReadScope & { storePath: string },
): ExactSessionEntry | undefined {
  const memory = captureMemoryExactSessionReader(scope);
  if (memory) {
    const entry = memory.read(scope.sessionKey, scope.projection);
    return entry ? { sessionKey: scope.sessionKey, entry } : undefined;
  }
  const options = toDatabaseOptions(resolveSqliteScope({ ...scope, sessionKey: "" }));
  return loadExactSessionEntryCandidatesReadOnly({
    readSource: { ...options, path: resolveAurotroneAgentSqlitePath(options) },
    projection: scope.projection,
    readOnly: true,
    sessionKeys: [scope.sessionKey],
  })[0];
}
