import path from "node:path";
import { isMainThread } from "node:worker_threads";
import { resolveStateDir } from "../config/paths.js";
import { assertEngineStoreExecutionAllowed } from "../infra/database-engine/admission-scope.js";
import { isGatewayExternallySupervised } from "../infra/gateway-supervision.js";
import { enableNodeSqliteKyselyStatementCache } from "../infra/kysely-sync.js";
import {
  openNodeSqliteDatabase,
  resolveExistingSqliteFileUri,
  supportsNodeSqliteExtensionLoading,
} from "../infra/node-sqlite.js";
import { registerProcessExitCleanup } from "../infra/process-exit-cleanup.js";
import {
  isPostgresSqlConnection,
  sqlPublicationAnchor,
  type EngineConnection,
} from "../infra/sql-connection.js";
import { readSqliteDatabaseIntegrityVerification } from "../infra/sqlite-database-admission.js";
import { quarantineOrphanedSqliteSidecars } from "../infra/sqlite-files.js";
import {
  isTerminalSqliteIntegrityError,
  type SqliteIntegrityDiagnostics,
  type SqliteIntegrityOperation,
} from "../infra/sqlite-integrity.js";
import { admitSqliteSchema } from "../infra/sqlite-schema-facts.js";
import {
  isSqliteSchemaVersionError,
  readSqliteWriterAppVersion,
} from "../infra/sqlite-user-version.js";
import { prepareSqliteDatabaseDirectory } from "../infra/sqlite-wal-filesystem.js";
import { createSqliteWalReclamationResult } from "../infra/sqlite-wal-reclamation.js";
import {
  configureSqliteConnectionPragmas,
  configureSqlitePreSchemaPragmas,
  type SqliteWalMaintenance,
} from "../infra/sqlite-wal.js";
import { SqliteWorkerOpenRefusedError } from "../infra/sqlite-worker-contract.js";
import { assertExistingDatabaseIdentity } from "../infra/sqlite-worker-identity.js";
import { requestSqliteWorkerOperationAdmission } from "../infra/sqlite-worker-operation-admission.js";
import { normalizeAgentId } from "../routing/session-key.js";
import { VERSION } from "../version.js";
import {
  assertAgentCreationClaimCurrent,
  registerAgentCreationClaimHandle,
  reserveAgentCreationClaimAdmission,
} from "./agent-creation-claim.js";
import {
  AgentDatabaseAdmissionError,
  assertAgentDatabaseAdmitted,
  classifyAgentDatabaseFailure,
} from "./agent-database-admission.js";
import {
  getAgentDeletionDatabaseCleanup,
  registerAgentDeletionDatabaseCleanup,
} from "./agent-deletion-cleanup.js";
import { assertCanonicalSessionValidationSchema } from "./aurotrone-agent-canonical-validation-schema.js";
import { createAurotroneAgentDatabaseAdmissionOwner } from "./aurotrone-agent-db-admission.js";
import {
  getAurotroneAgentDatabaseIfOpen,
  retainAgentDatabase,
} from "./aurotrone-agent-db-borrower.js";
import type {
  AurotroneAgentDatabase,
  AurotroneAgentDatabaseOptions,
  AurotroneAgentDatabaseRegistrationObserver,
  AurotroneAgentDatabaseRepairAdmission,
} from "./aurotrone-agent-db-contract.js";
import { agentEngineInput, openAgentEngineStore } from "./aurotrone-agent-db-engine.js";
import {
  assertAurotroneAgentDatabaseIdentity,
  registerAurotroneAgentDatabaseIdentity,
} from "./aurotrone-agent-db-identity.js";
import { readAgentDatabaseLeaseProvenance } from "./aurotrone-agent-db-lease-provenance.js";
import {
  hasAgentDatabaseMaintenanceAuthority,
  assertAurotroneAgentDatabaseLease,
  claimAurotroneAgentDatabaseLease,
  recordAurotroneAgentDatabaseAdmission,
  releaseAurotroneAgentDatabaseLease,
  type AurotroneAgentIntegrityVerificationReceiver,
  type prepareAurotroneAgentDatabaseWorkerLease,
} from "./aurotrone-agent-db-lease.js";
import {
  agentDatabaseLifecycle as cache,
  startAgentDatabaseOpenTiming,
  recordAurotroneAgentDatabaseOpenFailure,
  closeCachedAurotroneAgentDatabase,
  createAgentDatabaseScopeOwnedClose,
  closeMaintenanceAgentDatabase,
  closeAurotroneAgentDatabaseByPathAsync,
  closeAurotroneAgentDatabases,
  refreshAgentDatabaseIdleTimer,
  registerAgentDatabaseHandle,
  retainFailedAgentDatabaseClose,
  revokePendingAgentDatabaseOpen,
  type PendingAgentDatabaseOpen,
} from "./aurotrone-agent-db-lifecycle.js";
import { ensureAurotroneAgentDatabasePermissions } from "./aurotrone-agent-db-permissions.js";
import { closeIdleAurotroneAgentDatabaseReadOnly } from "./aurotrone-agent-db-readonly-scope.js";
import { hasRegisteredAurotroneAgentDatabasePath } from "./aurotrone-agent-db-registry-listing.js";
import { registerAurotroneAgentDatabase } from "./aurotrone-agent-db-registry.js";
import {
  assertAgentDatabaseResourceAdmission,
  matchesAgentDatabaseReadCandidatePath,
  type AurotroneAgentDatabaseReadCandidateResource,
} from "./aurotrone-agent-db-resources.js";
import { agentDatabaseIntegrityBeforeMutationSteps } from "./aurotrone-agent-db-schema-admission.js";
import {
  assertCanonicalAgentPersistenceVersion,
  assertCurrentAgentSchemaMetadata,
  assertExistingAgentSchemaOwner,
  assertSupportedAgentSchemaVersion,
  readExistingAgentSchemaMeta,
} from "./aurotrone-agent-db-schema-helpers.js";
import { ensureAurotroneAgentSchema } from "./aurotrone-agent-db-schema.js";
import { revalidateAgentDatabaseTerminalOpen } from "./aurotrone-agent-db-terminal.js";
import {
  adoptAurotroneAgentDatabaseValidation,
  adoptAurotroneAgentDatabaseSchema,
  getAurotroneAgentDatabaseValidation,
  invalidateAurotroneAgentDatabaseValidation,
  publishAurotroneAgentDatabaseSchema,
  hasRevokedAurotroneAgentDatabaseValidation,
  setAurotroneAgentDatabaseValidation,
} from "./aurotrone-agent-db-validation-cache.js";
import { resolveAurotroneAgentSqlitePath } from "./aurotrone-agent-db.paths.js";
import { registerAurotroneAgentWalMaintenance } from "./aurotrone-agent-db.wal.js";
import {
  clearAurotroneDatabaseQuarantine,
  readAurotroneDatabaseQuarantineFailure,
} from "./aurotrone-quarantine-store.js";
import { getAurotroneDatabaseMaintenanceScope } from "./aurotrone-state-db-async-lifecycle.js";
import type { AurotroneStateDatabaseOptions } from "./aurotrone-state-db-contract.js";
import { AUROTRONE_SQLITE_BUSY_TIMEOUT_MS } from "./aurotrone-state-db.js";
import { resolveAurotroneStateSqlitePath } from "./aurotrone-state-db.paths.js";

export {
  AUROTRONE_AGENT_SCHEMA_VERSION,
  type AurotroneAgentDatabase,
  type AurotroneAgentDatabaseOptions,
} from "./aurotrone-agent-db-contract.js";
export { deferAurotroneAgentPostCommitPublication } from "./aurotrone-agent-db-lifecycle.js";
export {
  listAurotroneRegisteredAgentDatabases,
  readAurotroneAgentDatabaseRegistryToken,
} from "./aurotrone-agent-db-registry.js";
export { ensureAurotroneAgentDatabaseSchema } from "./aurotrone-agent-db-schema.js";
export {
  isIncognitoAurotroneAgentSqlitePath,
  resolveIncognitoAurotroneAgentSqlitePath,
  resolveAurotroneAgentSqlitePath,
} from "./aurotrone-agent-db.paths.js";

export function clearAurotroneAgentDatabaseOpenFailure(
  pathname: string,
  options: AurotroneStateDatabaseOptions = {},
): boolean {
  const resolvedPath = path.resolve(pathname);
  const cleared = clearAurotroneDatabaseQuarantine(resolvedPath, { env: options.env });
  cache.terminal.clear(resolvedPath);
  return cleared;
}

export type { AurotroneAgentDatabaseWriteAdmission } from "./aurotrone-agent-db-admission.js";
export const {
  openAurotroneAgentDatabase,
  openAurotroneAgentDatabaseInWorker,
  runAurotroneAgentWriteTransaction,
  withAurotroneAgentDatabaseAsync,
  withAurotroneAgentDatabaseRuntime,
  withAurotroneAgentDatabaseRuntimeFromExecution,
  withAurotroneAgentDatabaseAdmission,
} = createAurotroneAgentDatabaseAdmissionOwner(openAurotroneAgentDatabaseSteps);

function* openAurotroneAgentDatabaseSteps(
  options: AurotroneAgentDatabaseOptions,
  pending?: PendingAgentDatabaseOpen,
  preparedLease?: ReturnType<typeof prepareAurotroneAgentDatabaseWorkerLease>,
  registrationObserver?: AurotroneAgentDatabaseRegistrationObserver,
  repairAdmission?: AurotroneAgentDatabaseRepairAdmission,
): SqliteIntegrityOperation<AurotroneAgentDatabase> {
  const engineInput = agentEngineInput();
  const integrityCheck = engineInput
    ? undefined
    : (repairAdmission?.integrityCheck ??
      getAurotroneDatabaseMaintenanceScope()?.sqliteIntegrityCheck);
  if (engineInput) {
    assertEngineStoreExecutionAllowed();
  }
  const agentId = normalizeAgentId(options.agentId);
  assertAgentDatabaseAdmitted(agentId, { env: options.env });
  const databaseOptions = { ...options, agentId };
  const pathname = resolveAurotroneAgentSqlitePath(databaseOptions);
  const existingIdentity = preparedLease?.existingIdentity ?? repairAdmission?.expectedIdentity;
  const assertCurrent = (database?: Pick<AurotroneAgentDatabase, "db" | "path">) => {
    repairAdmission?.assertCurrent?.();
    if (existingIdentity) {
      if (database) {
        assertAurotroneAgentDatabaseIdentity(database, existingIdentity);
      } else {
        assertExistingDatabaseIdentity(pathname, existingIdentity.key, existingIdentity.birthtime);
      }
    }
  };
  assertCurrent();
  assertAgentCreationClaimCurrent(databaseOptions);
  getAgentDeletionDatabaseCleanup(databaseOptions)?.assertCurrent();
  const opened = getAurotroneAgentDatabaseIfOpen(databaseOptions);
  if (opened) {
    assertCurrent(opened);
    if (preparedLease) {
      throw new Error("A prepared Worker lease cannot adopt an existing agent database handle");
    }
    if (pending?.workerPrepared) {
      adoptAurotroneAgentDatabaseSchema(opened, true, true);
    }
    return opened;
  }
  assertAgentDatabaseResourceAdmission({ agentId, path: pathname });
  if (!pending) {
    revokePendingAgentDatabaseOpen(pathname);
  }
  const cached = cache.databases.get(pathname);
  const allowExtension = !process.permission && supportsNodeSqliteExtensionLoading();
  if (!existingIdentity) {
    quarantineOrphanedSqliteSidecars(pathname);
  }
  revalidateAgentDatabaseTerminalOpen(pathname);
  const persistedFailure = readAurotroneDatabaseQuarantineFailure("agent", pathname, {
    env: databaseOptions.env,
  });
  if (persistedFailure) {
    recordAurotroneAgentDatabaseOpenFailure(pathname, persistedFailure);
    throw persistedFailure;
  }
  if (cached) {
    closeCachedAurotroneAgentDatabase(cached);
    cache.databases.delete(pathname);
    cache.failures.delete(pathname);
  }
  const leaseEnvironment = {
    ...(options.env ?? process.env),
    AUROTRONE_STATE_DIR: resolveStateDir(options.env ?? process.env),
    ...(isGatewayExternallySupervised(options.env ?? process.env)
      ? { AUROTRONE_SUPERVISOR_MODE: "external" }
      : {}),
  };
  if (
    preparedLease &&
    (preparedLease.receipt.agentId !== agentId || preparedLease.receipt.path !== pathname)
  ) {
    throw new Error("Prepared agent database lease belongs to another store");
  }
  let reuseIntegrity = false;
  let liveOwnerProvenance: string | undefined;
  const diagnostics: SqliteIntegrityDiagnostics = {};
  const validation = pending?.validation ?? preparedLease?.validation;
  const captureVerification: AurotroneAgentIntegrityVerificationReceiver = (
    runtimeIntegrityAllowed,
    admittedFileProvenance,
  ) => {
    reuseIntegrity = runtimeIntegrityAllowed;
    liveOwnerProvenance = admittedFileProvenance;
  };
  const releaseOptions = { env: leaseEnvironment, initializationAgentPaths: [pathname] };
  assertCurrent();
  const leaseId = preparedLease
    ? preparedLease.claim(captureVerification)
    : claimAurotroneAgentDatabaseLease(
        { agentId, path: pathname, env: leaseEnvironment },
        undefined,
        captureVerification,
      );
  if (pending) {
    pending.assertHeld = () =>
      assertAurotroneAgentDatabaseLease(leaseId, {
        agentId,
        path: pathname,
        env: leaseEnvironment,
      });
  }
  const finishPhase = startAgentDatabaseOpenTiming(
    agentId,
    pathname,
    pending ? "async" : "sync",
    diagnostics,
  );
  let openedDb: EngineConnection | undefined;
  let openedDatabase: AurotroneAgentDatabase | undefined;
  let openedWalMaintenance: SqliteWalMaintenance | undefined;
  let releaseCreationAdmission: (() => void) | undefined;
  try {
    assertCurrent();
    if (preparedLease && !isMainThread) {
      try {
        requestSqliteWorkerOperationAdmission({
          stage: "prepare",
          facts: { kind: "agent-validation-start", lease: preparedLease.receipt },
        });
      } catch (error) {
        throw new SqliteWorkerOpenRefusedError(error);
      }
    }
    if (!existingIdentity) {
      ensureAurotroneAgentDatabasePermissions(pathname, databaseOptions);
      prepareSqliteDatabaseDirectory(pathname);
    }
    closeIdleAurotroneAgentDatabaseReadOnly(pathname);
    const db = openNodeSqliteDatabase(
      existingIdentity ? resolveExistingSqliteFileUri(pathname) : pathname,
      { allowExtension, timeout: engineInput ? undefined : AUROTRONE_SQLITE_BUSY_TIMEOUT_MS },
    );
    openedDb = db;
    let selected: EngineConnection = db;
    registerAurotroneAgentDatabaseIdentity(db, resolveAurotroneStateSqlitePath(leaseEnvironment));
    assertCurrent({ db, path: pathname });
    if (existingIdentity) {
      ensureAurotroneAgentDatabasePermissions(pathname, databaseOptions);
    }
    db.enableLoadExtension(false);
    enableNodeSqliteKyselyStatementCache(db);
    if (preparedLease) {
      db.exec("PRAGMA temp_store = FILE");
    }
    finishPhase("open");
    const validationDatabase = { db, path: pathname, agentId };
    if (validation && !engineInput) {
      adoptAurotroneAgentDatabaseValidation(validationDatabase, validation);
    }
    let isValidatedReopen = Boolean(getAurotroneAgentDatabaseValidation(validationDatabase));
    const reuseAdmittedIntegrity =
      reuseIntegrity || (pending?.workerPrepared === true && pending.integrityRevoked !== true);
    let reusedSchema = false;
    let walMaintenance: SqliteWalMaintenance;
    try {
      if (engineInput) {
        if (pending) {
          releaseCreationAdmission = reserveAgentCreationClaimAdmission(
            pending,
            databaseOptions,
            async () => {
              await closeAurotroneAgentDatabaseByPathAsync(pathname, agentId);
            },
          );
        }
        selected = openAgentEngineStore(db, agentId, pathname, false, (connection, error) => {
          selected = openedDb = connection;
          throw error;
        });
        openedDb = selected;
        walMaintenance = {
          checkpoint: () => false,
          stop: async () => {},
          reclaimFreePages: createSqliteWalReclamationResult,
          close: () => true,
        };
        setAurotroneAgentDatabaseValidation({ db: selected, path: pathname, agentId });
        isValidatedReopen = true;
        reusedSchema = true;
      } else {
        reusedSchema = adoptAurotroneAgentDatabaseSchema(
          validationDatabase,
          reuseAdmittedIntegrity,
          pending?.workerPrepared,
        );
        if (!reusedSchema) {
          admitSqliteSchema(db, (userVersion) => {
            assertSupportedAgentSchemaVersion(db, pathname, userVersion);
          });
        }
        const existingSchema = readExistingAgentSchemaMeta(db);
        assertExistingAgentSchemaOwner(existingSchema, agentId, pathname);
        if (reusedSchema) {
          assertCurrentAgentSchemaMetadata(existingSchema, agentId, pathname);
        }
        if (pending) {
          releaseCreationAdmission = reserveAgentCreationClaimAdmission(
            pending,
            databaseOptions,
            async () => {
              await closeAurotroneAgentDatabaseByPathAsync(pathname, agentId);
            },
          );
        }
        diagnostics.integrityGateReason =
          preparedLease?.integrityRevoked === true ||
          pending?.integrityRevoked === true ||
          hasRevokedAurotroneAgentDatabaseValidation(pathname, validation)
            ? "revoked"
            : reuseIntegrity
              ? "no-proof"
              : "lease-class";
        let verification: { verifiedAt: number } | undefined;
        if (diagnostics.integrityGateReason === "revoked") {
          isValidatedReopen = false;
          reusedSchema = false;
        } else if (reuseIntegrity) {
          verification = readSqliteDatabaseIntegrityVerification(db);
        }
        const requiresCurrentVersionConvergence = yield* agentDatabaseIntegrityBeforeMutationSteps(
          db,
          agentId,
          pathname,
          {
            runtimeAdmission: true,
            diagnostics,
            verification,
            reuseRuntimeIntegrity:
              (isValidatedReopen && reuseAdmittedIntegrity) ||
              (diagnostics.integrityGateReason === "lease-class" &&
                liveOwnerProvenance !== undefined &&
                readAgentDatabaseLeaseProvenance(pathname) === liveOwnerProvenance),
            admittedSchema: reusedSchema,
            integrityCheck,
            integrityTables: repairAdmission?.integrityTables ?? [],
          },
        );
        assertCurrent(validationDatabase);
        if (!diagnostics.integrityGateOutcome || diagnostics.integrityGateOutcome === "cached") {
          delete diagnostics.integrityGateReason;
        }
        if (isValidatedReopen && (!existingSchema || requiresCurrentVersionConvergence)) {
          invalidateAurotroneAgentDatabaseValidation(pathname, "a reopen that must converge");
          isValidatedReopen = false;
        }
        assertCanonicalAgentPersistenceVersion(db, pathname);
        finishPhase("validation");
        configureSqlitePreSchemaPragmas(db, {
          busyTimeoutMs: AUROTRONE_SQLITE_BUSY_TIMEOUT_MS,
        });
        walMaintenance = configureSqliteConnectionPragmas(db, {
          busyTimeoutMs: AUROTRONE_SQLITE_BUSY_TIMEOUT_MS,
          autoCheckpointPages: 0,
          databaseLabel: `aurotrone-agent:${agentId}`,
          databasePath: pathname,
          foreignKeys: true,
          synchronous: "NORMAL",
        });
        openedWalMaintenance = walMaintenance;
        finishPhase("configuration");
        assertCurrent(validationDatabase);
        if (
          !existingSchema ||
          requiresCurrentVersionConvergence ||
          (!isValidatedReopen && readSqliteWriterAppVersion(db) !== VERSION)
        ) {
          ensureAurotroneAgentSchema(
            db,
            agentId,
            pathname,
            undefined,
            undefined,
            undefined,
            false,
            integrityCheck,
          );
        }
        finishPhase("schema");
        selected = openAgentEngineStore(db, agentId, pathname);
      }
    } catch (err) {
      if (diagnostics.integrityGateOutcome === "failed") {
        finishPhase("validation");
      }
      openedWalMaintenance?.close();
      if (selected.isOpen) {
        selected.close();
      }
      if (isPostgresSqlConnection(selected) && db.isOpen) {
        db.close();
      }
      const current = cache.databases.get(pathname);
      if (!current || current.db === db) {
        invalidateAurotroneAgentDatabaseValidation(pathname, "a failed open");
      }
      const refused = classifyAgentDatabaseFailure(agentId, pathname, err, databaseOptions);
      if (
        !(refused instanceof AgentDatabaseAdmissionError) &&
        err instanceof Error &&
        (isSqliteSchemaVersionError(err) || isTerminalSqliteIntegrityError(err))
      ) {
        recordAurotroneAgentDatabaseOpenFailure(pathname, err);
      }
      throw refused;
    }
    assertCurrent({ db: selected, path: pathname });
    ensureAurotroneAgentDatabasePermissions(pathname, databaseOptions);
    if (!reusedSchema) {
      admitSqliteSchema(db);
      assertCanonicalSessionValidationSchema(db);
    }
    const database = { agentId, db: selected, path: pathname, walMaintenance };
    openedDatabase = database;
    if (hasAgentDatabaseMaintenanceAuthority()) {
      throw new Error(
        "Agent database maintenance is in progress; retry after aurotrone doctor --fix completes.",
      );
    }
    registerAgentDeletionDatabaseCleanup(database, databaseOptions)?.registerClose(
      createAgentDatabaseScopeOwnedClose(database, "Agent deletion cleanup"),
    );
    registerAgentCreationClaimHandle(database, databaseOptions)?.registerClose(
      createAgentDatabaseScopeOwnedClose(database, "Agent creation claim"),
    );
    if (
      !isValidatedReopen ||
      !hasRegisteredAurotroneAgentDatabasePath(database, { env: options.env })
    ) {
      assertCurrent(database);
      registerAurotroneAgentDatabase(
        {
          agentId,
          path: pathname,
          env: options.env,
          schemaVersion: readExistingAgentSchemaMeta(selected)?.schemaVersion ?? undefined,
          admittedDb:
            integrityCheck === "quick" && diagnostics.integrityGateOutcome !== "pending"
              ? undefined
              : selected,
        },
        registrationObserver,
      );
    } else if (!reusedSchema) {
      publishAurotroneAgentDatabaseSchema(database);
    }
    cache.terminal.clear(pathname);
    cache.unregisterExitClose ??= registerProcessExitCleanup(closeAurotroneAgentDatabases);
    finishPhase("registration");
    registerAgentDatabaseHandle(database, leaseId, leaseEnvironment);
    assertCurrent(database);
    recordAurotroneAgentDatabaseAdmission(leaseId, {
      agentId,
      path: pathname,
      env: leaseEnvironment,
    });
    refreshAgentDatabaseIdleTimer(database);
    if (isMainThread) {
      registerAurotroneAgentWalMaintenance(database, leaseEnvironment);
    }
    getAurotroneDatabaseMaintenanceScope()?.own(database.db, "agent-handles", () =>
      closeMaintenanceAgentDatabase(database),
    );
    releaseCreationAdmission?.();
    return database;
  } catch (error) {
    const deferLeaseRelease =
      preparedLease !== undefined && !isMainThread && error instanceof SqliteWorkerOpenRefusedError;
    let closeError: unknown;
    if (openedDatabase) {
      try {
        closeCachedAurotroneAgentDatabase(openedDatabase);
      } catch (caught) {
        closeError = caught;
      }
    }
    if (openedDb && (openedDb.isOpen || sqlPublicationAnchor(openedDb).isOpen)) {
      const successor = cache.databases.get(pathname);
      if (pending && successor && successor.db !== openedDb) {
        const retainedDb = openedDb;
        retainFailedAgentDatabaseClose(agentId, pathname, () => {
          openedWalMaintenance?.close();
          if (retainedDb.isOpen) {
            retainedDb.close();
          }
          const anchor = sqlPublicationAnchor(retainedDb);
          if (isPostgresSqlConnection(retainedDb) && anchor.isOpen) {
            anchor.close();
          }
          releaseAurotroneAgentDatabaseLease(leaseId, releaseOptions);
        });
        throw error;
      }
      invalidateAurotroneAgentDatabaseValidation(pathname, "an open that retained its database");
      const retainedDatabase =
        openedDatabase ??
        ({
          agentId,
          db: openedDb,
          path: pathname,
          walMaintenance: openedWalMaintenance ?? {
            checkpoint: () => false,
            stop: async () => {},
            reclaimFreePages: createSqliteWalReclamationResult,
            close: () => false,
          },
        } satisfies AurotroneAgentDatabase);
      cache.databases.set(pathname, retainedDatabase);
      refreshAgentDatabaseIdleTimer(retainedDatabase);
      cache.leases.set(pathname, { leaseId, env: leaseEnvironment });
      cache.failures.set(pathname, closeError ?? error);
      getAurotroneDatabaseMaintenanceScope()?.own(retainedDatabase.db, "agent-handles", () =>
        closeMaintenanceAgentDatabase(retainedDatabase),
      );
      cache.unregisterExitClose ??= registerProcessExitCleanup(closeAurotroneAgentDatabases);
    } else if (!deferLeaseRelease) {
      const closeOutcome = error instanceof SqliteWorkerOpenRefusedError ? "read-only" : undefined;
      try {
        releaseAurotroneAgentDatabaseLease(leaseId, releaseOptions, closeOutcome);
      } catch (releaseError) {
        retainFailedAgentDatabaseClose(agentId, pathname, () =>
          releaseAurotroneAgentDatabaseLease(leaseId, releaseOptions, closeOutcome),
        );
        throw releaseError;
      }
    }
    throw closeError ?? error;
  }
}

export function borrowAurotroneAgentDatabase(options: AurotroneAgentDatabaseOptions): {
  db: EngineConnection;
  release: () => void;
} {
  const { db } = openAurotroneAgentDatabase(options);
  return { db, release: retainAgentDatabase(db) };
}

export function isAurotroneAgentDatabaseOpen(pathname: string): boolean {
  return cache.databases.get(path.resolve(pathname))?.db.isOpen === true;
}

export function retainAurotroneAgentDatabaseReadCandidates(
  candidates: readonly Pick<AurotroneAgentDatabaseReadCandidateResource, "path" | "scope">[],
  env: NodeJS.ProcessEnv,
): { databases: readonly AurotroneAgentDatabase[]; release: () => void } {
  const retained: Array<{ database: AurotroneAgentDatabase; release: () => void }> = [];
  const release = () => {
    for (const reader of retained.toReversed()) {
      reader.release();
    }
  };
  try {
    for (const database of cache.databases.values()) {
      if (
        !database.db.isOpen ||
        database.db.isTransaction ||
        !candidates.some((candidate) =>
          matchesAgentDatabaseReadCandidatePath(candidate, database.path),
        )
      ) {
        continue;
      }
      let admitted: AurotroneAgentDatabase | undefined;
      try {
        admitted = getAurotroneAgentDatabaseIfOpen({
          agentId: database.agentId,
          path: database.path,
          env,
        });
      } catch {
        continue;
      }
      if (admitted === database) {
        retained.push({ database, release: retainAgentDatabase(database.db) });
      }
    }
    return { databases: retained.map(({ database }) => database), release };
  } catch (error) {
    release();
    throw error;
  }
}

export {
  closeAurotroneAgentDatabaseByPath,
  closeAurotroneAgentDatabaseByPathAsync,
  closeAurotroneAgentDatabasesForTest,
  closeAurotroneAgentDatabasesAsync,
  settleAurotroneAgentDatabaseWorkerClose,
} from "./aurotrone-agent-db-lifecycle.js";

export { getAurotroneAgentDatabaseIfOpen } from "./aurotrone-agent-db-borrower.js";
export { inspectAurotroneAgentDatabaseOwner } from "./aurotrone-agent-db-owner-read.js";
