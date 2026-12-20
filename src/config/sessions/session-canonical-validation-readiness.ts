import { setTimeout as delay } from "node:timers/promises";
import { withEngineStoreAdmission } from "../../infra/database-engine/admission-scope.js";
import { isGatewayExternallySupervised } from "../../infra/gateway-supervision.js";
import { runSqliteReadOperationSync } from "../../infra/sqlite-schema-facts.js";
import { createSubsystemLogger } from "../../logging/subsystem.js";
import { normalizeAgentId } from "../../routing/session-key.js";
import { loadAurotroneAgentCanonicalValidationReceipt } from "../../state/aurotrone-agent-canonical-validation-receipt.js";
import {
  isAurotroneAgentDatabasePathCurrent,
  readAurotroneAgentDatabaseIdentity,
} from "../../state/aurotrone-agent-db-identity.js";
import { retainAurotroneAgentDatabaseReadOnly } from "../../state/aurotrone-agent-db-readonly.js";
import {
  getAurotroneAgentDatabaseValidation,
  hasAurotroneAgentCanonicalValidation,
  markAurotroneAgentCanonicalValidation,
} from "../../state/aurotrone-agent-db-validation-cache.js";
import {
  isIncognitoAurotroneAgentSqlitePath,
  resolveAurotroneAgentSqlitePath,
  type AurotroneAgentDatabaseOptions,
} from "../../state/aurotrone-agent-db.js";
import {
  resolveAurotroneStateDirForDatabasePath,
  resolveAurotroneStateSqlitePath,
} from "../../state/aurotrone-state-db.paths.js";
import {
  withSqliteReclamationWorker,
  type ClaimedReclamationWorkerUse,
} from "./session-accessor.sqlite-reclamation-worker.js";
import { runExclusiveSqliteSessionWrite } from "./session-accessor.sqlite-scope.js";
import { withSqliteMutationWorkerLifetime } from "./session-accessor.sqlite-worker-request.js";

const MAX_BATCH_ROWS = 128;
const MAX_BATCH_BYTES = 1024 * 1024;
const CONTENTION_BACKOFF_MS = [0, 25, 100, 250] as const;
const log = createSubsystemLogger("sessions/canonical-validation");
const runtimeDrains = new Map<string, Promise<void>>();

export async function certifySessionCanonicalValidationPending(
  options: AurotroneAgentDatabaseOptions,
  withWorker: ClaimedReclamationWorkerUse = withSqliteReclamationWorker,
  assertCurrentOwner?: () => void,
): Promise<void> {
  const assertOwnerCurrent = () => assertCurrentOwner?.();
  assertOwnerCurrent();
  const sourceEnv = options.env ?? process.env;
  const pathname = resolveAurotroneAgentSqlitePath(options);
  if (isIncognitoAurotroneAgentSqlitePath(pathname, options)) {
    return;
  }
  const native = withEngineStoreAdmission(() => retainAurotroneAgentDatabaseReadOnly(options));
  if (!native.found) {
    return;
  }
  const { database, claim } = native;
  const validationOwner = { database, isCurrent: claim.isCurrent };
  const drainKey = readAurotroneAgentDatabaseIdentity(database).incarnation;
  let oversizedRows = 0;
  try {
    const initialize = withEngineStoreAdmission(() =>
      runSqliteReadOperationSync(database.db, () => {
        loadAurotroneAgentCanonicalValidationReceipt(database);
        return !hasAurotroneAgentCanonicalValidation(database);
      }),
    );
    if (!initialize) {
      return;
    }
    let initializeCanonicalValidation = true;
    const databaseOptions = {
      agentId: normalizeAgentId(options.agentId),
      path: readAurotroneAgentDatabaseIdentity(database).filename,
      env: {
        AUROTRONE_STATE_DIR: resolveAurotroneStateDirForDatabasePath(
          options.database?.path ?? resolveAurotroneStateSqlitePath(sourceEnv),
        ),
        ...(isGatewayExternallySupervised(sourceEnv)
          ? { AUROTRONE_SUPERVISOR_MODE: "external" }
          : {}),
      },
    };
    return await withSqliteMutationWorkerLifetime(
      databaseOptions,
      async ({ assertCurrent: assertReadinessCurrent }) => {
        const shareRuntimeDrain =
          withWorker === withSqliteReclamationWorker && assertCurrentOwner === undefined;
        const drain = async () => {
          let contendedBatches = 0;
          while (true) {
            assertOwnerCurrent();
            assertReadinessCurrent();
            claim.assertCurrent();
            const result = await withSqliteMutationWorkerLifetime(
              databaseOptions,
              async ({ assertCurrent, signal }) =>
                await withWorker(
                  databaseOptions,
                  claim,
                  async (worker) => {
                    const assertCommitAllowed = () => {
                      assertOwnerCurrent();
                      assertReadinessCurrent();
                      assertCurrent();
                      worker.assertCurrent(databaseOptions, claim);
                    };
                    assertCommitAllowed();
                    return await worker.runCanonicalValidation({
                      databaseOptions,
                      claim,
                      validationOwner,
                      maxRows: MAX_BATCH_ROWS,
                      maxBytes: MAX_BATCH_BYTES,
                      initializeCanonicalValidation,
                      withWriteAdmission: async (run, reclamationAdmission) =>
                        await runExclusiveSqliteSessionWrite(
                          databaseOptions,
                          async () => {
                            let refusal: { error: unknown } | undefined;
                            try {
                              assertCommitAllowed();
                            } catch (error) {
                              refusal = { error };
                            }
                            await run(refusal);
                          },
                          "session.canonical-validation.certify",
                          { reclamationAdmission },
                          "worker",
                          signal,
                        ),
                    });
                  },
                  () => {
                    assertOwnerCurrent();
                    assertReadinessCurrent();
                    assertCurrent();
                    claim.assertCurrent();
                  },
                  signal,
                ),
            );
            assertOwnerCurrent();
            assertReadinessCurrent();
            claim.assertCurrent();
            const currentValidation = getAurotroneAgentDatabaseValidation(database);
            if (!currentValidation) {
              throw new Error("SQLite session reclamation database owner is no longer current");
            }
            oversizedRows += result.oversizedRows;
            if (!result.hasMore) {
              if (
                !isAurotroneAgentDatabasePathCurrent(database) ||
                !markAurotroneAgentCanonicalValidation(database)
              ) {
                throw new Error("SQLite session reclamation database owner is no longer current");
              }
              return;
            }
            if (initializeCanonicalValidation) {
              initializeCanonicalValidation = false;
              continue;
            }
            if (result.certifiedRows === 0) {
              const waitMs = CONTENTION_BACKOFF_MS[contendedBatches] ?? 250;
              contendedBatches = Math.min(contendedBatches + 1, CONTENTION_BACKOFF_MS.length - 1);
              await delay(waitMs);
            } else {
              contendedBatches = 0;
            }
          }
        };
        let completion: Promise<void> | undefined;
        let ownsDrain = false;
        try {
          assertOwnerCurrent();
          assertReadinessCurrent();
          claim.assertCurrent();
          completion = shareRuntimeDrain ? runtimeDrains.get(drainKey) : undefined;
          ownsDrain = completion === undefined;
          if (!completion) {
            completion = drain();
            if (shareRuntimeDrain) {
              runtimeDrains.set(drainKey, completion);
            }
          }
          await completion;
          assertOwnerCurrent();
          assertReadinessCurrent();
          claim.assertCurrent();
          if (
            !isAurotroneAgentDatabasePathCurrent(database) ||
            !hasAurotroneAgentCanonicalValidation(database)
          ) {
            throw new Error("SQLite session reclamation database owner is no longer current");
          }
        } finally {
          if (ownsDrain && runtimeDrains.get(drainKey) === completion) {
            runtimeDrains.delete(drainKey);
          }
        }
      },
    );
  } finally {
    claim.release();
    if (oversizedRows > 0) {
      log.warn("Canonical session validation processed oversized rows in its Worker", {
        path: pathname,
        rows: oversizedRows,
        batchByteLimit: MAX_BATCH_BYTES,
      });
    }
  }
}
