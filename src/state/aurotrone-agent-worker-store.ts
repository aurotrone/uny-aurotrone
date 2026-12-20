import { randomUUID } from "node:crypto";
import { addAbortListener } from "node:events";
import { performance } from "node:perf_hooks";
import { deserialize, serialize } from "node:v8";
import type { Result } from "@aurotrone/normalization-core/result";
import { cloneEnvWithPlatformSemantics } from "../config/config-env-vars.js";
import { resolveStateDir } from "../config/state-dir.js";
import { materializeErrorStack } from "../infra/error-graph-internal.js";
import { formatErrorMessage } from "../infra/errors.js";
import { sqlPublicationAnchor, type EngineConnection } from "../infra/sql-connection.js";
import {
  createSqliteLifecycleAggregateError,
  throwSqliteLifecycleErrors,
} from "../infra/sqlite-lifecycle-errors.js";
import {
  assertExistingDatabaseIdentity,
  normalizeDatabasePath,
} from "../infra/sqlite-worker-identity.js";
import {
  createSqliteWorkerOperationAdmission,
  type SqliteWorkerAdmissionRequest,
  type SqliteWorkerOperationAdmission,
} from "../infra/sqlite-worker-operation-admission.js";
import type { RetainedWorkerTransactionAdmission } from "../infra/sqlite-worker-operation-settlement.js";
import {
  reserveSqliteWorkerInputPreparation,
  type SqliteWorkerOperations,
  type SqliteWorkerStore,
} from "../infra/sqlite-worker-store.js";
import { createSubsystemLogger } from "../logging/subsystem.js";
import { warnPluginSdkDeprecation } from "../plugins/sdk-deprecation.js";
import {
  getGatewayRestartDrainSignal,
  getGatewayShutdownCleanupSignal,
} from "../process/gateway-work-admission.js";
import { normalizeAgentId } from "../routing/session-key.js";
import { AgentDatabaseExecutionAdmissionClosedError } from "./agent-database-admission-error.js";
import { waitForAgentDatabasePreparation } from "./agent-database-preparation-context.js";
import { retainAgentDatabase } from "./aurotrone-agent-db-borrower.js";
import type { AurotroneAgentDatabaseOptions } from "./aurotrone-agent-db-contract.js";
import { readAurotroneAgentDatabaseIdentity } from "./aurotrone-agent-db-identity.js";
import { registerAurotroneAgentDatabaseAsyncResource } from "./aurotrone-agent-db-lifecycle.js";
import { getAurotroneAgentDatabaseIfOpen } from "./aurotrone-agent-db.js";
import { resolveAurotroneAgentSqlitePath } from "./aurotrone-agent-db.paths.js";
import type { AgentDatabaseRequestExecutionSource } from "./aurotrone-agent-execution-admission-contract.js";
import type {
  AgentDatabaseExecutionScope,
  AurotroneAgentDatabaseExecution,
} from "./aurotrone-agent-execution-contract.js";
import { captureAurotroneAgentDatabaseExecutionAsync } from "./aurotrone-agent-execution.js";
import { runAurotroneAgentWorkerWrite } from "./aurotrone-agent-write-admission.js";
import {
  captureAurotroneStateDatabaseReadAdmission,
  registerAurotroneStateDatabaseAsyncResource,
} from "./aurotrone-state-db-cache.js";
import { resolveAurotroneStateSqlitePath } from "./aurotrone-state-db.paths.js";

const log = createSubsystemLogger("state/agent-db");

function reportCompletedPublicationCleanupFailure(error: unknown): void {
  try {
    log.warn(`Agent publication completed before cleanup failed: ${formatErrorMessage(error)}`);
  } catch {}
}

export type AurotroneAgentSqliteWorkerStore<Operations extends SqliteWorkerOperations> = {
  execute<Key extends keyof Operations>(
    command: { type: Key; input: Operations[Key]["input"] },
    assertCurrent: () => void,
    options?: { signal?: AbortSignal },
  ): Promise<Operations[Key]["output"]>;
  executeExisting<Key extends keyof Operations>(
    command: { type: Key; input: Operations[Key]["input"] },
    assertCurrent: () => void,
    options?: { signal?: AbortSignal },
  ): Promise<{ value: Operations[Key]["output"] } | undefined>;
  run<T>(
    operation: (scope: Pick<SqliteWorkerStore<Operations>, "execute">) => Promise<T>,
    assertCurrent: () => void,
  ): Promise<T>;
  close(): Promise<void>;
};

export type AurotroneAgentSqliteWorkerAuthorityV2 = {
  version: 2;
  assertCurrent(): void;
};

export type AurotroneAgentSqliteWorkerStoreV2<Operations extends SqliteWorkerOperations> =
  AurotroneAgentSqliteWorkerStore<Operations> & {
    readonly terminalSignal: AbortSignal;
    prepare(options?: { signal?: AbortSignal }): Promise<void>;
  };

export function executeAurotroneAgentWorkerPublication<
  Operations extends SqliteWorkerOperations,
  Key extends keyof Operations,
>(
  scope: AgentDatabaseExecutionScope,
  publication: {
    id: string;
    moduleUrl: string;
    input: unknown;
    command: { type: Key; input: Operations[Key]["input"] };
  },
  options?: { signal?: AbortSignal },
): Promise<Operations[Key]["output"]> {
  const { command } = publication;
  if (typeof command.type !== "string") {
    throw new Error("Agent publication commands require a string type");
  }
  const result = scope.execute(
    {
      type: "database.domain.publish",
      input: { ...publication, command: { type: command.type, input: command.input } },
    },
    options,
  );
  // SAFETY: The paired static module owns this serialized command/result contract.
  return result as Promise<Operations[Key]["output"]>;
}

type AgentWorkerPublicationExecution = Pick<
  AurotroneAgentDatabaseExecution,
  | "agentId"
  | "path"
  | "fileIdentity"
  | "assertCurrent"
  | "captureGenerationClaim"
  | "prepare"
  | "runExisting"
  | "release"
>;

type AgentWorkerPublicationOptions = {
  moduleUrl: URL;
  input: unknown;
  readCustody?: AgentDatabaseRequestExecutionSource["readCustody"];
  priority?: "background";
  observeWriteExecution?: (elapsedMs: number) => void;
  assertAdmission?: (request: SqliteWorkerAdmissionRequest) => SqliteWorkerAdmissionRequest;
  observeAdmission?: (
    admission: SqliteWorkerOperationAdmission,
    retained: RetainedWorkerTransactionAdmission,
  ) => void;
  onAdmitted?: (request: SqliteWorkerAdmissionRequest) => void;
};

/** @deprecated Use openAurotroneAgentSqliteWorkerStoreV2 without a native handle; final compatibility day: 2026-12-31. Removal in the first January 2027 stable release. */
export function openAurotroneAgentSqliteWorkerStore<Operations extends SqliteWorkerOperations>(
  inputOptions: AurotroneAgentDatabaseOptions,
  publicationSource: EngineConnection,
  worker: AgentWorkerPublicationOptions,
): Promise<AurotroneAgentSqliteWorkerStore<Operations>>;
export function openAurotroneAgentSqliteWorkerStore<Operations extends SqliteWorkerOperations>(
  inputOptions: AurotroneAgentDatabaseOptions,
  publicationSource: EngineConnection | { execution: AgentWorkerPublicationExecution },
  worker: AgentWorkerPublicationOptions,
): Promise<AurotroneAgentSqliteWorkerStore<Operations>>;
export function openAurotroneAgentSqliteWorkerStore<Operations extends SqliteWorkerOperations>(
  inputOptions: AurotroneAgentDatabaseOptions,
  publicationSource:
    | EngineConnection
    | {
        execution: AgentWorkerPublicationExecution &
          Pick<AurotroneAgentDatabaseExecution, "capturePreparedGenerationClaim">;
      },
  worker: AgentWorkerPublicationOptions,
): Promise<AurotroneAgentSqliteWorkerStore<Operations>>;
export async function openAurotroneAgentSqliteWorkerStore<Operations extends SqliteWorkerOperations>(
  inputOptions: AurotroneAgentDatabaseOptions,
  publicationSource: EngineConnection | { execution: AgentWorkerPublicationExecution },
  worker: AgentWorkerPublicationOptions,
): Promise<AurotroneAgentSqliteWorkerStore<Operations>> {
  if (!("execution" in publicationSource)) {
    warnPluginSdkDeprecation({
      family: "sqlite-runtime-native-access",
      method: "openAurotroneAgentSqliteWorkerStore(nativeDatabase)",
      replacement: "openAurotroneAgentSqliteWorkerStoreV2",
    });
  }
  return createAurotroneAgentSqliteWorkerStore(inputOptions, publicationSource, worker);
}

export async function openAurotroneAgentSqliteWorkerStoreV2<
  Operations extends SqliteWorkerOperations,
>(
  inputOptions: AurotroneAgentDatabaseOptions,
  authority: AurotroneAgentSqliteWorkerAuthorityV2,
  worker: AgentWorkerPublicationOptions,
): Promise<AurotroneAgentSqliteWorkerStoreV2<Operations>> {
  if (authority.version !== 2 || typeof authority.assertCurrent !== "function") {
    throw new Error("Agent worker storage requires V2 live authority");
  }
  return createAurotroneAgentSqliteWorkerStore(inputOptions, { authority }, worker);
}

async function createAurotroneAgentSqliteWorkerStore<Operations extends SqliteWorkerOperations>(
  inputOptions: AurotroneAgentDatabaseOptions,
  publicationSource:
    | EngineConnection
    | { execution: AgentWorkerPublicationExecution }
    | { authority: AurotroneAgentSqliteWorkerAuthorityV2 },
  worker: AgentWorkerPublicationOptions,
): Promise<AurotroneAgentSqliteWorkerStoreV2<Operations>> {
  const env = cloneEnvWithPlatformSemantics(inputOptions.env ?? process.env);
  env.AUROTRONE_STATE_DIR = resolveStateDir(env);
  const options = {
    ...inputOptions,
    agentId: normalizeAgentId(inputOptions.agentId),
    env,
    path: resolveAurotroneAgentSqlitePath({ ...inputOptions, env }),
  };
  const ownedAuthority = "authority" in publicationSource ? publicationSource.authority : undefined;
  ownedAuthority?.assertCurrent();
  if (ownedAuthority) {
    const preparation = waitForAgentDatabasePreparation(options.agentId, { env });
    if (preparation) {
      await preparation;
      ownedAuthority.assertCurrent();
    }
  }
  const expectedDatabase =
    "execution" in publicationSource || "authority" in publicationSource
      ? undefined
      : publicationSource;
  const prepared = expectedDatabase
    ? readAurotroneAgentDatabaseIdentity({ db: expectedDatabase })
    : undefined;
  const expectedIdentity = prepared
    ? {
        kind: "file" as const,
        physicalIdentity: prepared.identity,
        nativeLocation: prepared.filename,
        birthtime: prepared.birthtime,
      }
    : undefined;
  const moduleUrl = new URL(worker.moduleUrl).href;
  const input = structuredClone(worker.input);
  const state = captureAurotroneStateDatabaseReadAdmission(
    resolveAurotroneStateSqlitePath(options.env),
  );
  const terminalExecution = ownedAuthority
    ? await captureAurotroneAgentDatabaseExecutionAsync(options)
    : undefined;
  const capturedExecution =
    terminalExecution ??
    ("execution" in publicationSource ? publicationSource.execution : undefined);
  let revoked = false;
  const terminal = new AbortController();
  let terminalReason: Error | undefined;
  let closing: Promise<void> | undefined;
  let drainExecution: AurotroneAgentDatabaseExecution | undefined;
  let releaseBorrow: (() => void) | undefined;
  let unregisterAgent: (() => void) | undefined;
  let unregisterState: (() => void) | undefined;
  const pending = new Set<Promise<unknown>>();
  const cleanupSignal = getGatewayShutdownCleanupSignal();
  const reportTerminal = (error: unknown) => {
    if (terminalReason) {
      return;
    }
    const reason = error instanceof Error ? error : new Error(formatErrorMessage(error));
    materializeErrorStack(reason);
    terminalReason = reason;
    revoked = true;
    void Promise.resolve().then(async () => {
      await Promise.allSettled(pending);
      terminal.abort(reason);
    });
  };
  const stopObservingExecution = terminalExecution?.onTerminal(reportTerminal);
  const releaseDrainExecution = async () => {
    await drainExecution?.release();
    drainExecution = undefined;
  };
  const assertHeld = (cleanup = false) => {
    if (revoked && !cleanup) {
      throw (
        terminalReason ??
        new AgentDatabaseExecutionAdmissionClosedError("Agent database Worker owner is closed")
      );
    }
    try {
      state.assertCurrent();
      if (!cleanup) {
        ownedAuthority?.assertCurrent();
      }
      if (capturedExecution) {
        capturedExecution.assertCurrent();
        return;
      }
    } catch (error) {
      if (!cleanup) {
        reportTerminal(error);
      }
      throw error;
    }
    const current = getAurotroneAgentDatabaseIfOpen(options);
    if (
      !expectedDatabase ||
      !current ||
      current.db !== expectedDatabase ||
      !expectedDatabase.isOpen ||
      normalizeDatabasePath(sqlPublicationAnchor(expectedDatabase).location() ?? "") !==
        prepared?.filename
    ) {
      throw new Error("Borrowed agent database closed or changed before Worker admission");
    }
  };
  const close = (): Promise<void> => {
    revoked = true;
    cleanupListener[Symbol.dispose]();
    closing ??= (async () => {
      await Promise.allSettled(pending);
      stopObservingExecution?.();
      await releaseDrainExecution();
      if (ownedAuthority) {
        await capturedExecution?.release();
      }
      releaseBorrow?.();
      releaseBorrow = undefined;
      unregisterAgent?.();
      unregisterState?.();
    })().catch((error: unknown) => {
      closing = undefined;
      throw error;
    });
    return closing;
  };
  const cleanupListener = addAbortListener(cleanupSignal, () => {
    const release = releaseDrainExecution();
    pending.add(release);
    void release
      .finally(() => pending.delete(release))
      .catch(reportCompletedPublicationCleanupFailure);
  });
  try {
    if (
      capturedExecution &&
      (capturedExecution.agentId !== options.agentId || capturedExecution.path !== options.path)
    ) {
      throw new Error("Agent publication source differs from its captured executor");
    }
    assertHeld();
    if (expectedIdentity) {
      assertExistingDatabaseIdentity(
        options.path,
        `file:${expectedIdentity.physicalIdentity}`,
        expectedIdentity.birthtime,
      );
    }
    unregisterAgent = registerAurotroneAgentDatabaseAsyncResource({
      agentId: options.agentId,
      path: options.path,
      revoke: () => {
        reportTerminal(
          new AgentDatabaseExecutionAdmissionClosedError(
            "Agent database Worker owner is closed: admission revoked",
          ),
        );
      },
      close,
    });
    unregisterState = registerAurotroneStateDatabaseAsyncResource({
      admission: state,
      close: async () => {
        reportTerminal(
          new AgentDatabaseExecutionAdmissionClosedError(
            "Agent database Worker state admission closed",
          ),
        );
        await close();
      },
    });
    if (expectedDatabase) {
      releaseBorrow = retainAgentDatabase(expectedDatabase);
    }
  } catch (error) {
    try {
      await close();
    } catch (cleanupError) {
      throw new AggregateError(
        [error, cleanupError],
        "Agent publication setup and cleanup failed",
        {
          cause: cleanupError,
        },
      );
    }
    throw error;
  }
  const runPublication = <T>(
    assertCurrent: () => void,
    operation: (
      execution: AurotroneAgentDatabaseExecution,
      source: AgentDatabaseRequestExecutionSource,
    ) => Promise<T>,
    signal?: AbortSignal,
    prepare = false,
  ): Promise<T> => {
    if (revoked) {
      return Promise.reject(
        terminalReason ??
          new AgentDatabaseExecutionAdmissionClosedError("Agent database Worker owner is closed"),
      );
    }
    const assert = () => {
      assertHeld();
      assertCurrent();
      assertHeld();
    };
    let execution: AurotroneAgentDatabaseExecution | undefined;
    const source: AgentDatabaseRequestExecutionSource = {
      assertCurrent: assert,
      readCustody: worker.readCustody,
      createAdmission(binding) {
        return (retained) => {
          const admission = createSqliteWorkerOperationAdmission((request, grant) => {
            binding.authorize(worker.assertAdmission?.(request) ?? request);
            if (!grant(() => worker.onAdmitted?.(request))) {
              throw new Error("Agent publication authority expired");
            }
          }, binding.attachment);
          try {
            worker.observeAdmission?.(admission, retained);
          } catch (error) {
            try {
              admission.abortConstruction();
            } catch (cleanupError) {
              throw createSqliteLifecycleAggregateError(
                [error, cleanupError],
                "Agent publication construction and cleanup failed",
                error,
              );
            }
            throw error;
          }
          return { nativeLocations: binding.nativeLocations, admission };
        };
      },
    };
    const result = (async () => {
      let completed: Result<T, unknown>;
      let writeStartedAt: number | undefined;
      try {
        const publicationValue = await runAurotroneAgentWorkerWrite(
          options,
          async () => {
            if (worker.observeWriteExecution) {
              writeStartedAt = performance.now();
            }
            assert();
            execution = await captureAurotroneAgentDatabaseExecutionAsync(
              options,
              { expectedIdentity },
              prepare ? "inherit" : undefined,
            );
            assert();
            return operation(execution, source);
          },
          undefined,
          signal,
          worker.priority,
        );
        completed = { ok: true, value: publicationValue };
      } catch (error) {
        completed = { ok: false, error };
      }
      if (writeStartedAt !== undefined) {
        try {
          worker.observeWriteExecution?.(performance.now() - writeStartedAt);
        } catch (error) {
          reportCompletedPublicationCleanupFailure(error);
        }
      }
      let releasing: AurotroneAgentDatabaseExecution | undefined = execution;
      if (
        completed.ok &&
        !revoked &&
        getGatewayRestartDrainSignal().aborted &&
        !cleanupSignal.aborted
      ) {
        const previous = drainExecution;
        drainExecution = execution;
        releasing = previous;
      }
      try {
        await releasing?.release();
      } catch (releaseError) {
        if (!completed.ok) {
          throw createSqliteLifecycleAggregateError(
            [completed.error, releaseError],
            "Agent publication and executor release failed",
            completed.error,
          );
        }
        reportCompletedPublicationCleanupFailure(releaseError);
      }
      if (!completed.ok) {
        throw completed.error;
      }
      return completed.value;
    })();
    pending.add(result);
    void result.finally(() => pending.delete(result)).catch(() => {});
    return result;
  };
  const executeCommand = async <Key extends keyof Operations, Output>(
    command: { type: Key; input: Operations[Key]["input"] },
    assertCurrent: () => void,
    select: (receipt: { value: Operations[Key]["output"] } | undefined) => Output,
    commandOptions?: { signal?: AbortSignal },
  ): Promise<Output> => {
    commandOptions?.signal?.throwIfAborted();
    if (typeof command.type !== "string") {
      throw new Error("Agent publication commands require a string type");
    }
    const publication = {
      id: randomUUID(),
      moduleUrl,
      input,
      command: { type: command.type, input: command.input },
    };
    const captured = serialize(publication);
    const preparation = reserveSqliteWorkerInputPreparation(captured.byteLength, "snapshot");
    try {
      return await runPublication(
        assertCurrent,
        async (execution, source) => {
          const receipt = await execution.runExisting(source, async (scope) => ({
            value: await preparation.handoff(() =>
              executeAurotroneAgentWorkerPublication<Operations, Key>(
                scope,
                // SAFETY: These private bytes snapshot this method's typed publication above.
                deserialize(captured) as typeof publication,
                commandOptions,
              ),
            ),
          }));
          return select(receipt);
        },
        commandOptions?.signal,
      );
    } finally {
      preparation.release();
    }
  };
  return {
    terminalSignal: terminal.signal,
    async prepare(prepareOptions) {
      prepareOptions?.signal?.throwIfAborted();
      return runPublication(
        () => {},
        (execution, source) => execution.prepare(source, prepareOptions?.signal),
        prepareOptions?.signal,
        true,
      );
    },
    execute(command, assertCurrent, commandOptions) {
      return executeCommand(
        command,
        assertCurrent,
        (receipt) => {
          if (!receipt) {
            throw new Error("Agent database disappeared before publication");
          }
          return receipt.value;
        },
        commandOptions,
      );
    },
    executeExisting(command, assertCurrent, commandOptions) {
      return executeCommand(command, assertCurrent, (receipt) => receipt, commandOptions);
    },
    run<T>(
      operation: (scope: Pick<SqliteWorkerStore<Operations>, "execute">) => Promise<T>,
      assertCurrent: () => void,
    ): Promise<T> {
      return runPublication(assertCurrent, async (execution, source) => {
        const cleanupSource: AgentDatabaseRequestExecutionSource = {
          assertCurrent: () => assertHeld(true),
          createAdmission(binding) {
            return () => ({
              nativeLocations: binding.nativeLocations,
              admission: createSqliteWorkerOperationAdmission((request, grant) => {
                if (request.stage !== "prepare") {
                  throw new Error("Publication cleanup cannot open storage or admit a transaction");
                }
                binding.authorize(request);
                if (!grant()) {
                  throw new Error("Agent publication cleanup authority expired");
                }
              }, binding.attachment),
            });
          },
        };
        const id = randomUUID();
        let bound = false;
        const failures: unknown[] = [];
        let outcome: Result<T, unknown>;
        try {
          const executed = await execution.runExisting(source, async (scope) => {
            await scope.execute({
              type: "database.domain.bind",
              input: { id, moduleUrl, input },
            });
            bound = true;
            let accepting = true;
            const commands = new Set<Promise<unknown>>();
            const commandFailures: unknown[] = [];
            let callback: Result<T, unknown>;
            try {
              const callbackValue = await operation({
                execute: (command, commandOptions) => {
                  if (!accepting) {
                    return Promise.reject(new Error("Agent publication operation is closed"));
                  }
                  if (typeof command.type !== "string") {
                    return Promise.reject(
                      new Error("Agent publication commands require a string type"),
                    );
                  }
                  const commandResult = scope.execute(
                    {
                      type: "database.domain.execute",
                      input: { id, command: { type: command.type, input: command.input } },
                    },
                    commandOptions,
                  );
                  commands.add(commandResult);
                  void commandResult.then(
                    () => commands.delete(commandResult),
                    (error: unknown) => {
                      if (!commandFailures.includes(error)) {
                        commandFailures.push(error);
                      }
                      commands.delete(commandResult);
                    },
                  );
                  // SAFETY: The paired static module owns this serialized command/result contract.
                  return commandResult as Promise<Operations[typeof command.type]["output"]>;
                },
              });
              callback = { ok: true, value: callbackValue };
            } catch (error) {
              callback = { ok: false, error };
            }
            accepting = false;
            await Promise.allSettled(commands);
            if (!callback.ok) {
              failures.push(callback.error);
            }
            for (const error of commandFailures) {
              if (!failures.includes(error)) {
                failures.push(error);
              }
            }
            if (!callback.ok) {
              throw callback.error;
            }
            return { value: callback.value };
          });
          outcome = executed
            ? { ok: true, value: executed.value }
            : { ok: false, error: new Error("Agent database disappeared before publication") };
        } catch (error) {
          outcome = { ok: false, error };
        }
        if (!outcome.ok && !failures.includes(outcome.error)) {
          failures.push(outcome.error);
        }
        if (bound) {
          try {
            await execution.runExisting(
              cleanupSource,
              (scope) => scope.execute({ type: "database.domain.close", input: { id } }),
              { retireNativeOnFailure: true },
            );
          } catch (error) {
            if (!(error instanceof AgentDatabaseExecutionAdmissionClosedError)) {
              if (outcome.ok && failures.length === 0) {
                reportCompletedPublicationCleanupFailure(error);
              } else {
                failures.push(error);
              }
            }
          }
        }
        throwSqliteLifecycleErrors(failures, "Agent publication and cleanup failed");
        if (!outcome.ok) {
          throw outcome.error;
        }
        return outcome.value;
      });
    },
    close,
  };
}
