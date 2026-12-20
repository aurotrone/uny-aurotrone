import { createSessionWorkerExecutionSource } from "../config/sessions/session-worker-execution-source.js";
import {
  readDatabasePathIdentity,
  readDatabasePathIdentitySync,
  type DatabasePathIdentity,
} from "../infra/sqlite-worker-identity.js";
import { normalizeAgentId } from "../routing/session-key.js";
import { assertAgentSessionWriteAdmission } from "../sessions/session-agent-work-admission.js";
import { resolveGlobalSingleton } from "../shared/global-singleton.js";
import * as creationClaims from "./agent-creation-claim.js";
import {
  captureAgentDatabaseAdmission,
  isAgentDatabaseStartupReadReady,
} from "./agent-database-admission.js";
import {
  assertAgentDeletionCleanupAliases,
  assertAgentDeletionExecutionCleanupAccess,
  getAgentDeletionDatabaseCleanup,
} from "./agent-deletion-cleanup.js";
import type { AurotroneAgentDatabaseOptions } from "./aurotrone-agent-db-contract.js";
import { registerAurotroneAgentDatabaseAsyncResource } from "./aurotrone-agent-db-resources.js";
import {
  isSameAurotroneAgentDatabasePath,
  resolveAurotroneAgentSqlitePath,
} from "./aurotrone-agent-db.paths.js";
import type { AgentDatabaseRequestExecutionSource } from "./aurotrone-agent-execution-admission-contract.js";
import type {
  AgentDatabaseExecutionFileIdentity,
  AgentDatabaseExecutionState,
  AurotroneAgentDatabaseExecution,
} from "./aurotrone-agent-execution-contract.js";
import { createAgentDatabaseExecution } from "./aurotrone-agent-execution-owner.js";
import {
  assertAgentDatabaseExecutionCreationIdentity,
  assertAgentDatabaseExecutionSharedState,
  toAgentExecutionConstraints,
  type AgentDatabaseExecutionCaptureConstraints,
  supportsAurotroneAgentDatabaseExecution,
} from "./aurotrone-agent-execution-scope.js";
import { runAurotroneAgentWorkerWrite } from "./aurotrone-agent-write-admission.js";
import { openAuroStateDatabaseCache } from "./aurotrone-state-db-cache.js";
import { resolveAurotroneStateSqlitePath } from "./aurotrone-state-db.paths.js";
import { captureAurotroneStateReadContext } from "./aurotrone-state-worker-context.js";

export { supportsAurotroneAgentDatabaseExecution } from "./aurotrone-agent-execution-scope.js";

const executionState = resolveGlobalSingleton<AgentDatabaseExecutionState>(
  Symbol.for("aurotrone.agentDatabaseExecutionOwners"),
  () => ({ owners: new Map(), idle: new Set() }),
);
const executions = executionState.owners;

export function getPendingAurotroneAgentDatabasePreparation(
  physicalPath: string,
  admission: "read" | "write" = "write",
): Promise<void> | undefined {
  const pending = executions.get(physicalPath)?.getPendingPreparation();
  return pending && admission === "read" && isAgentDatabaseStartupReadReady(physicalPath)
    ? undefined
    : pending;
}

export function readPendingAurotroneAgentDatabaseIdentity(pathname: string) {
  const owner = executions.get(pathname);
  const identity = owner?.getOpeningIdentity();
  return owner && identity ? { agentId: owner.agentId, identity } : undefined;
}

export async function captureAgentDeletionDatabaseExecution(
  options: AurotroneAgentDatabaseOptions,
): Promise<AurotroneAgentDatabaseExecution> {
  const cleanup = getAgentDeletionDatabaseCleanup(options);
  if (cleanup?.worker && cleanup.ownsDatabase) {
    cleanup.assertCurrentHost();
    const pathname = resolveAurotroneAgentSqlitePath(options);
    const previous =
      executions.get(pathname) ??
      executions.get((await readDatabasePathIdentity(pathname)).canonicalPath);
    if (previous) {
      assertAgentDatabaseExecutionSharedState(options, previous.sharedDatabaseKey);
      assertAgentDeletionExecutionCleanupAccess(previous, options);
      await previous.retireForCleanup();
      cleanup.assertCurrentHost();
    }
  }
  return captureAurotroneAgentDatabaseExecutionAsync(options);
}

export async function prepareAurotroneAgentDatabaseIdentity(
  options: AurotroneAgentDatabaseOptions,
  assertCurrent: () => void,
  signal?: AbortSignal,
  onRegistryChange?: AgentDatabaseRequestExecutionSource["onRegistryChange"],
): Promise<AgentDatabaseExecutionFileIdentity | undefined> {
  const assertPrepared = () => {
    signal?.throwIfAborted();
    assertCurrent();
  };
  assertPrepared();
  let execution: AurotroneAgentDatabaseExecution | undefined;
  try {
    return await runAurotroneAgentWorkerWrite(
      options,
      async () => {
        assertPrepared();
        execution = await captureAurotroneAgentDatabaseExecutionAsync(options, {}, "inherit");
        assertPrepared();
        const source = createSessionWorkerExecutionSource(
          assertPrepared,
          `Agent ${options.agentId} database preparation admission expired`,
        );
        await execution.prepare(
          onRegistryChange ? { ...source, onRegistryChange } : source,
          signal,
        );
        assertPrepared();
        return execution.fileIdentity;
      },
      undefined,
      signal,
    );
  } finally {
    await execution?.release();
  }
}

export async function prepareAurotroneAgentDatabaseExecution(
  options: AurotroneAgentDatabaseOptions,
  assertCurrent: () => void,
  signal?: AbortSignal,
): Promise<void> {
  await prepareAurotroneAgentDatabaseIdentity(options, assertCurrent, signal);
}

export function captureAurotroneAgentDatabaseExecution(
  options: AurotroneAgentDatabaseOptions,
  constraints: AgentDatabaseExecutionCaptureConstraints = {},
  inheritCreationIdentity = false,
): AurotroneAgentDatabaseExecution {
  return captureAgentDatabaseExecution(options, constraints, inheritCreationIdentity);
}

export async function captureAurotroneAgentDatabaseExecutionAsync(
  options: AurotroneAgentDatabaseOptions,
  constraints: AgentDatabaseExecutionCaptureConstraints = {},
  creation?: "inherit" | "observed-absence",
): Promise<AurotroneAgentDatabaseExecution & { readonly capturedIdentity: DatabasePathIdentity }> {
  const capture = (identity: DatabasePathIdentity) => {
    const observed = Object.freeze({ ...identity });
    return Object.assign(
      captureAgentDatabaseExecution(
        options,
        {
          ...constraints,
          ...(!constraints.expectedCreationIdentity &&
          !constraints.expectedIdentity &&
          (observed.key.startsWith("file:") || creation === "observed-absence")
            ? toAgentExecutionConstraints(observed)
            : {}),
        },
        creation === "inherit",
        observed,
      ),
      { capturedIdentity: observed },
    );
  };
  const pathname = resolveAurotroneAgentSqlitePath(options);
  const previous = executions.get(pathname);
  const published = previous?.fileIdentity;
  if (constraints.expectedCreationIdentity?.canonicalPath === pathname) {
    return capture(constraints.expectedCreationIdentity);
  }
  if (published?.nativeLocation === pathname) {
    return capture({
      key: `file:${published.physicalIdentity}`,
      canonicalPath: published.nativeLocation,
      birthtime: published.birthtime,
    });
  }
  assertAgentSessionWriteAdmission(options);
  const statePath = resolveAurotroneStateSqlitePath(options.env);
  const state = captureAurotroneStateReadContext(
    statePath,
    openAuroStateDatabaseCache.getKnownAurotroneStateDatabaseIdentity(statePath),
  );
  const assertAgentCurrent = captureAgentDatabaseAdmission(options.agentId, { env: options.env });
  const creationClaim = creationClaims.captureAgentCreationClaim(options);
  const cleanup = getAgentDeletionDatabaseCleanup(options);
  const cleanupOwner = cleanup?.ownsDatabase ? cleanup : undefined;
  let releaseRetained: (() => Promise<void>) | undefined;
  let retired = false;
  const unregister = registerAurotroneAgentDatabaseAsyncResource(
    {
      agentId: options.agentId,
      path: pathname,
      revoke: () => {
        retired = true;
      },
      close: async () => {},
    },
    options,
  );
  try {
    releaseRetained = previous?.retain();
    const observed = await readDatabasePathIdentity(pathname);
    state.admission.assertCurrent();
    (cleanupOwner?.assertCurrentHost ?? assertAgentCurrent)();
    creationClaim?.assertCurrent();
    cleanup?.assertCurrentHost();
    if (retired || (previous && executions.get(pathname) !== previous)) {
      throw new Error("Agent database execution owner retired during capture");
    }
    if (
      published &&
      (observed.key !== `file:${published.physicalIdentity}` ||
        (published.birthtime !== undefined && observed.birthtime !== published.birthtime))
    ) {
      throw new Error("Agent database borrower belongs to another physical file");
    }
    return capture(observed);
  } finally {
    unregister();
    await releaseRetained?.();
  }
}

function captureAgentDatabaseExecution(
  options: AurotroneAgentDatabaseOptions,
  constraints: AgentDatabaseExecutionCaptureConstraints,
  inheritCreationIdentity: boolean,
  observed?: DatabasePathIdentity,
): AurotroneAgentDatabaseExecution {
  assertAgentSessionWriteAdmission(options);
  assertAgentDeletionCleanupAliases(options, isSameAurotroneAgentDatabasePath);
  const agentId = normalizeAgentId(options.agentId);
  const pathname = resolveAurotroneAgentSqlitePath(options);
  creationClaims.assertAgentCreationClaimAliases(options);
  if (!supportsAurotroneAgentDatabaseExecution(options)) {
    throw new Error("This agent database scope still requires its existing native owner");
  }
  let existing = executions.get(pathname);
  const expectedCreationIdentity = constraints.expectedCreationIdentity
    ? Object.freeze({ ...constraints.expectedCreationIdentity })
    : undefined;
  if (!existing || expectedCreationIdentity) {
    const identity = observed ?? readDatabasePathIdentitySync(pathname);
    existing ??= executions.get(identity.canonicalPath);
    if (expectedCreationIdentity) {
      assertAgentDatabaseExecutionCreationIdentity(
        pathname,
        expectedCreationIdentity,
        expectedCreationIdentity.key.startsWith("path:") && existing
          ? (existing.creationIdentity ?? identity)
          : identity,
        constraints.expectedIdentity,
      );
    }
    if (!existing) {
      return createAgentDatabaseExecution(
        options,
        {
          agentId,
          pathname,
          identity,
          initialIdentity: constraints.expectedIdentity,
          expectedCreationIdentity:
            expectedCreationIdentity ??
            (inheritCreationIdentity && identity.key.startsWith("path:") ? identity : undefined),
          requestedPath: constraints.requestedPath,
          observedIdentity: observed,
        },
        executionState,
      );
    }
  }
  if (existing.agentId !== agentId) {
    throw new Error(
      `Aurotrone agent database ${pathname} is already open for agent ${existing.agentId}; requested agent ${agentId}.`,
    );
  }
  assertAgentDatabaseExecutionSharedState(options, existing.sharedDatabaseKey);
  assertAgentDeletionExecutionCleanupAccess(existing, options);
  return existing.borrow(
    pathname,
    constraints.expectedIdentity,
    expectedCreationIdentity ?? (inheritCreationIdentity ? existing.creationIdentity : undefined),
    constraints.requestedPath,
    observed,
  );
}
