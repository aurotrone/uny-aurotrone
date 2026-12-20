import { extractErrorCode } from "@aurotrone/normalization-core/error-coercion";
import { isPromiseLike } from "@aurotrone/normalization-core/promise-like";
import { resolveGlobalSingleton } from "../shared/global-singleton.js";

export class SqliteSnapshotCleanupError extends Error {}

export class SqliteSnapshotDirectoryBusyError extends SqliteSnapshotCleanupError {
  override name = "SqliteSnapshotDirectoryBusyError";
}

export function classifyRetiredSqliteSnapshotRemovalError(
  directory: string,
  error: unknown,
): unknown {
  const code = extractErrorCode(error);
  if (
    error instanceof Error &&
    "syscall" in error &&
    (error.syscall === "rmdir" || error.syscall === "unlink") &&
    (code === "EBUSY" || code === "ENOTEMPTY")
  ) {
    return new SqliteSnapshotDirectoryBusyError(
      `SQLite retired snapshot directory removal is busy: ${directory}`,
      { cause: error },
    );
  }
  return error;
}

export class AurotroneStateOwnershipError extends Error {}

export class AurotroneStateOwnershipMetadataError extends AurotroneStateOwnershipError {
  constructor(
    readonly databasePath: string,
    message: string,
  ) {
    super(
      `Aurotrone shared state ownership metadata is invalid at ${databasePath}: ${message}. ` +
        "Repair it with AUROTRONE_SUPERVISOR_MODE=external aurotrone database ownership claim --manager <manager-id>.",
    );
    this.name = "AurotroneStateOwnershipMetadataError";
  }
}

export class AurotroneStateExternalOwnershipError extends AurotroneStateOwnershipError {
  constructor(
    readonly databasePath: string,
    readonly managerId: string,
  ) {
    super(
      `Aurotrone shared state database ${databasePath} is externally supervised by ${managerId}. ` +
        "Use that external supervisor with AUROTRONE_SUPERVISOR_MODE=external for writable operations.",
    );
    this.name = "AurotroneStateExternalOwnershipError";
  }
}

export const SqliteCoordinatorError = resolveGlobalSingleton(
  Symbol.for("aurotrone.sqliteCoordinatorError"),
  () =>
    class CoordinatorError extends Error {
      constructor(
        message: string,
        public override readonly cause?: unknown,
      ) {
        super(message);
        this.name = "SqliteCoordinatorError";
      }
    },
);
export type SqliteCoordinatorError = InstanceType<typeof SqliteCoordinatorError>;

export function createSqliteLifecycleAggregateError(
  errors: unknown[],
  message: string,
  cause: unknown,
): AggregateError {
  return new AggregateError(errors, message, { cause });
}

export function throwSqliteLifecycleErrors(errors: unknown[], message: string): void {
  if (errors.length === 1) {
    throw errors[0];
  }
  if (errors.length > 1) {
    throw createSqliteLifecycleAggregateError(errors, message, errors[0]);
  }
}

export function runWithSqliteCleanup<T>(
  resource: { release: () => void },
  operationLabel: string,
  operation: () => T,
): T {
  let result: T;
  try {
    result = operation();
    if (isPromiseLike(result)) {
      throw new SqliteCoordinatorError(`${operationLabel} must remain synchronous`);
    }
  } catch (operationError) {
    try {
      resource.release();
    } catch (releaseError) {
      throw createSqliteLifecycleAggregateError(
        [operationError, releaseError],
        `${operationLabel} and resource release both failed`,
        operationError,
      );
    }
    throw operationError;
  }
  try {
    resource.release();
  } catch (releaseError) {
    throw new SqliteCoordinatorError(
      `${operationLabel} completed, but releasing its resource failed`,
      releaseError,
    );
  }
  return result;
}
