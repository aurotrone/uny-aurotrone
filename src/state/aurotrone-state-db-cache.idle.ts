import { SQLITE_IDLE_HANDLE_TTL_MS } from "../infra/sqlite-handle-lifecycle.js";
import { createSubsystemLogger } from "../logging/subsystem.js";
import { runInDetachedAsyncContext } from "../shared/detached-async-context.js";
import type { StateDatabaseLifecycle } from "./aurotrone-state-db-cache.types.js";
import type {
  AurotroneStateDatabase,
  AurotroneStateDatabaseCloseOptions,
} from "./aurotrone-state-db-contract.js";

const log = createSubsystemLogger("state/db");

export function createStateDatabaseIdleRetirement(
  {
    cachedDatabases,
    retainedDatabaseHandles,
    idleTimers,
    idleReferences,
    borrowers,
  }: StateDatabaseLifecycle,
  retire: (
    database: AurotroneStateDatabase,
    retireAdmission: boolean,
    options: AurotroneStateDatabaseCloseOptions,
  ) => void,
) {
  const touch = (database: AurotroneStateDatabase): void => {
    if (
      !(cachedDatabases.get(database.path) === database && database.db.isOpen) &&
      retainedDatabaseHandles.get(database.db) !== database
    ) {
      return;
    }
    const previous = idleTimers.get(database.db);
    if (previous) {
      previous.refresh();
      return;
    }
    const timer = runInDetachedAsyncContext(() =>
      setTimeout(() => {
        idleTimers.delete(database.db);
        try {
          if (database.db.isOpen && database.db.isTransaction) {
            touch(database);
          } else if (
            !borrowers.get(database.db)?.references.size &&
            !idleReferences.get(database.db)?.size
          ) {
            retire(database, false, { busyTimeoutMs: 0, checkpointMode: "PASSIVE" });
          }
        } catch (error) {
          log.warn("Idle shared-state database cleanup failed", { path: database.path, error });
          touch(database);
        }
      }, SQLITE_IDLE_HANDLE_TTL_MS),
    );
    timer.unref();
    idleTimers.set(database.db, timer);
  };
  return {
    touch,
    retain(this: void, database: AurotroneStateDatabase): () => void {
      if (
        cachedDatabases.get(database.path) !== database ||
        !database.db.isOpen ||
        borrowers.get(database.db)?.retiring
      ) {
        throw new Error(
          "Aurotrone state database idle retention requires its current canonical handle",
        );
      }
      const references = idleReferences.get(database.db) ?? new Set<object>();
      const reference = {};
      references.add(reference);
      idleReferences.set(database.db, references);
      return () => {
        if (!references.delete(reference)) {
          return;
        }
        if (cachedDatabases.get(database.path) === database && database.db.isOpen) {
          touch(database);
        }
      };
    },
  };
}
