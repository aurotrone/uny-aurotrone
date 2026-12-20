import type { DatabasePathIdentity } from "../infra/sqlite-worker-identity.js";
import type { SqliteWorkerStateContext } from "../infra/sqlite-worker-state-context.js";
import { runPluginSharedStateWork } from "../plugins/plugin-shared-state-admission.js";
import {
  getAurotroneStateDatabaseTerminalFailureAsync,
  recordAurotroneStateDatabaseOpenFailure,
  openAuroStateDatabaseCache,
} from "./aurotrone-state-db-cache.js";
import { findAurotroneStateDatabaseFailure } from "./aurotrone-state-db-failure.js";
import type { AurotroneDatabaseMaintenanceScope } from "./aurotrone-state-maintenance-context.js";
import type { AurotroneStateWorkerContext } from "./aurotrone-state-worker-context.types.js";
import type {
  AurotroneStateWorkerOperations,
  AurotroneStateWorkerOperationOptions as OperationOptions,
} from "./aurotrone-state-worker-contract.js";
import { hydrateAurotroneStateWorkerError } from "./aurotrone-state-worker-error.js";
import {
  retainAurotroneStateWorkerLease,
  type AurotroneStateWorkerLease,
} from "./aurotrone-state-worker-lease.js";
import {
  runWithCapturedWorkerContext,
  runWithAurotroneStateWorkerStore,
} from "./aurotrone-state-worker-operation.js";
import { getAurotroneStateWorkerOwner as owner } from "./aurotrone-state-worker-owner.js";
import type { DomainScope } from "./aurotrone-state-worker-store.types.js";

export type { AurotroneStateWorkerLease } from "./aurotrone-state-worker-lease.js";

export function openAurotroneStateWorkerCleanupStore(
  databasePath: string,
  context: SqliteWorkerStateContext,
  assertOwned: () => void,
  identity: DatabasePathIdentity,
  maintenanceScope?: AurotroneDatabaseMaintenanceScope,
  options?: { waitForAcceptedOperations?: boolean },
) {
  return owner().openCleanup(
    databasePath,
    context,
    assertOwned,
    identity,
    maintenanceScope,
    options?.waitForAcceptedOperations,
  );
}

export async function executeAurotroneStateWorker<Key extends keyof AurotroneStateWorkerOperations>(
  context: AurotroneStateWorkerContext,
  command: { type: Key; input: AurotroneStateWorkerOperations[Key]["input"] },
): Promise<AurotroneStateWorkerOperations[Key]["output"]> {
  const result = await runAurotroneStateWorkerOperation(context, (scope) => scope.execute(command));
  context.admission.assertCurrent();
  return result;
}

export function createAurotroneStateWorkerLease(
  context: AurotroneStateWorkerContext,
  finalize?: (scope: DomainScope) => Promise<void>,
  onNativeLost?: () => void,
): AurotroneStateWorkerLease {
  return retainAurotroneStateWorkerLease(
    context,
    {
      open: (captured) => owner().open(captured),
      retainOperation: (store, listener) => owner().retainOperation(store, listener),
    },
    finalize,
    onNativeLost,
  );
}

export function runAurotroneStateWorkerOperation<T>(
  context: AurotroneStateWorkerContext,
  operation: (scope: DomainScope) => Promise<T>,
  options?: OperationOptions & { existingOnly?: false },
): Promise<T>;
export function runAurotroneStateWorkerOperation<T>(
  context: AurotroneStateWorkerContext,
  operation: (scope: DomainScope) => Promise<T>,
  options: OperationOptions & { existingOnly: boolean },
): Promise<T | undefined>;
export async function runAurotroneStateWorkerOperation<T>(
  context: AurotroneStateWorkerContext,
  operation: (scope: DomainScope) => Promise<T>,
  options?: OperationOptions,
): Promise<T | undefined> {
  return runPluginSharedStateWork(() =>
    runWithCapturedWorkerContext(context, async () => {
      try {
        options?.signal?.throwIfAborted();
        context.admission.assertCurrent();
        options?.assertCurrent?.();
        const failure = await getAurotroneStateDatabaseTerminalFailureAsync(
          context,
          options?.signal,
        );
        if (failure) {
          throw failure;
        }
        context.admission.assertCurrent();
        options?.assertCurrent?.();
        const store = await owner().open(context, options);
        if (!store) {
          options?.signal?.throwIfAborted();
          context.admission.assertCurrent();
          if (options?.existingOnly) {
            return undefined;
          }
          throw new Error("Canonical shared-state worker did not open its database");
        }
        const releaseOperation = owner().retainOperation(store);
        try {
          options?.signal?.throwIfAborted();
          context.admission.assertCurrent();
          options?.assertCurrent?.();
          return await runWithAurotroneStateWorkerStore(
            store,
            context,
            operation,
            options?.assertCurrent,
            options?.createAdmission,
            options?.signal,
          );
        } finally {
          void releaseOperation();
        }
      } catch (error) {
        const hydrated = hydrateAurotroneStateWorkerError(error);
        const failure = findAurotroneStateDatabaseFailure(hydrated, context.admission.databasePath);
        if (
          failure &&
          !openAuroStateDatabaseCache.getAurotroneStateDatabaseRecordedFailure(
            context.admission.databasePath,
          )
        ) {
          try {
            context.admission.assertCurrent();
          } catch {
            throw hydrated;
          }
          recordAurotroneStateDatabaseOpenFailure(context.admission.databasePath, failure);
        }
        throw hydrated;
      }
    }),
  );
}
