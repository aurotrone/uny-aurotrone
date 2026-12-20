import { hasErrnoCode } from "../infra/errno.js";
import { sqlPublicationAnchor } from "../infra/sql-connection.js";
import { isTerminalSqliteIntegrityError } from "../infra/sqlite-integrity.js";
import { stageSqliteTransactionState } from "../infra/sqlite-post-commit.js";
import { isSqliteSchemaVersionError } from "../infra/sqlite-user-version.js";
import { readTrackedStateDatabaseIdentity } from "../state/aurotrone-state-db-handle.js";
import { withExistingAurotroneStateDatabaseReadOnly } from "../state/aurotrone-state-db-readonly.js";
import { hasAurotroneStateTablesBeyondStartupCheckpoint } from "../state/aurotrone-state-db-schema-helpers.js";
import {
  isAurotroneStateDatabaseOpen,
  openAurotroneStateDatabase,
  runAurotroneStateWriteTransaction,
  type AurotroneStateDatabaseOptions,
} from "../state/aurotrone-state-db.js";
import {
  resolveDatabasePath,
  resolveAurotroneStateSqlitePath,
} from "../state/aurotrone-state-db.paths.js";
import { beginPluginStatePublication } from "./plugin-state-publication.js";
import { createPluginStateError, type PluginStateDatabase } from "./plugin-state-store.kernel.js";
import {
  PluginStateStoreError,
  type PluginStateStoreErrorCode,
  type PluginStateStoreOperation,
} from "./plugin-state-store.types.js";
export function wrapPluginStateError(
  error: unknown,
  operation: PluginStateStoreOperation,
  fallbackCode: PluginStateStoreErrorCode,
  message: string,
  pathname = resolveAurotroneStateSqlitePath(process.env),
): PluginStateStoreError {
  if (error instanceof PluginStateStoreError) {
    return error;
  }
  let publicMessage = message;
  if (fallbackCode === "PLUGIN_STATE_OPEN_FAILED") {
    if (isSqliteSchemaVersionError(error)) {
      publicMessage +=
        "\nThe state database uses a newer schema. Run an Aurotrone build that supports it.";
    } else if (error instanceof Error && isTerminalSqliteIntegrityError(error)) {
      publicMessage +=
        "\nDatabase integrity verification failed. Restore or repair the state database, then run aurotrone doctor --fix.";
    }
  }
  return createPluginStateError({
    code: fallbackCode,
    operation,
    message: publicMessage,
    path: pathname,
    cause: error,
  });
}

function openPluginStateDatabase(
  operation: PluginStateStoreOperation = "open",
  options: AurotroneStateDatabaseOptions = {},
): PluginStateDatabase {
  const env = options.env ?? process.env;
  const pathname = resolveAurotroneStateSqlitePath(env);
  try {
    return openAurotroneStateDatabase(options);
  } catch (error) {
    throw wrapPluginStateError(
      error,
      operation,
      "PLUGIN_STATE_OPEN_FAILED",
      "Failed to open the plugin state database.",
      pathname,
    );
  }
}

export function isMissingPluginStateTableError(error: unknown): boolean {
  return (
    error instanceof Error &&
    ((hasErrnoCode(error, "ERR_SQLITE_ERROR") &&
      error.message === "no such table: plugin_state_entries") ||
      (hasErrnoCode(error, "42P01") &&
        error.message === 'relation "plugin_state_entries" does not exist'))
  );
}

export function withPluginStateDatabaseReadOnly<T>(
  operationName: PluginStateStoreOperation,
  operation: (store: PluginStateDatabase) => T,
  options: AurotroneStateDatabaseOptions = {},
): T | undefined {
  const pathname = resolveDatabasePath(options);
  let operationStarted = false;
  try {
    return withExistingAurotroneStateDatabaseReadOnly(({ db, path }) => {
      operationStarted = true;
      try {
        return operation({ db, path });
      } catch (error) {
        if (isMissingPluginStateTableError(error)) {
          if (!hasAurotroneStateTablesBeyondStartupCheckpoint(db)) {
            return undefined;
          }
        }
        throw error;
      }
    }, options);
  } catch (error) {
    if (!operationStarted) {
      throw wrapPluginStateError(
        error,
        operationName,
        "PLUGIN_STATE_OPEN_FAILED",
        "Failed to open the plugin state database.",
        pathname,
      );
    }
    throw error;
  }
}
export function runWriteTransaction<T>(
  operation: PluginStateStoreOperation,
  write: (store: PluginStateDatabase) => T,
  options: AurotroneStateDatabaseOptions = {},
): T {
  if (!isAurotroneStateDatabaseOpen(resolveAurotroneStateSqlitePath(options.env ?? process.env))) {
    openPluginStateDatabase(operation, options);
  }
  return runAurotroneStateWriteTransaction(
    (store) => {
      const identity = readTrackedStateDatabaseIdentity(sqlPublicationAnchor(store.db))?.key;
      if (!identity) {
        throw new Error("Plugin state writer has no admitted source");
      }
      const publication = beginPluginStatePublication(() => identity);
      stageSqliteTransactionState(sqlPublicationAnchor(store.db), {
        stage() {},
        commit() {},
        prepareObservers: () => publication.finish("completed"),
        rollback: () => publication.finish("completed"),
        invalidate: () => publication.finish("unknown"),
      });
      return write(store);
    },
    options,
    {
      operationLabel: `pluginState.${operation}`,
    },
  );
}
