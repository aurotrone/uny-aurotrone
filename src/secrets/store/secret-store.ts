import { err, ok, type Result } from "@aurotrone/normalization-core/result";
import { isRedactedSecretValue } from "../../config/redact-sentinel.js";
import { normalizeSqliteNumber } from "../../infra/sqlite-number.js";
import { registerSecretValueForRedaction } from "../../logging/secret-redaction-registry.js";
import { createSubsystemLogger } from "../../logging/subsystem.js";
import {
  registerAurotroneStateDatabaseAsyncResource,
  registerAurotroneStateDatabaseLifecycleListener,
} from "../../state/aurotrone-state-db-cache.js";
import { executeExistingAurotroneStateRead } from "../../state/aurotrone-state-db-readonly.js";
import type { AurotroneStateDatabaseOptions } from "../../state/aurotrone-state-db.js";
import { resolveAurotroneStateSqlitePath } from "../../state/aurotrone-state-db.paths.js";
import {
  captureAurotroneStateReadWorkerContext,
  captureAurotroneStateWorkerContext,
} from "../../state/aurotrone-state-worker-context.js";
import type { AurotroneStateWorkerContext } from "../../state/aurotrone-state-worker-context.types.js";
import { executeAurotroneStateWorker } from "../../state/aurotrone-state-worker-store.js";
import { sealSecretSentinel } from "../sentinel.js";
import { publishSecretStoreChange, subscribeSecretStoreChanges } from "./secret-store-changes.js";
import {
  captureSecretStoreExpiryCutoffs,
  type SecretStoreExpiryResult,
} from "./secret-store-expiry.kernel.js";
import { SecretStoreValidationError } from "./secret-store-validation-error.js";
import {
  assertSecretStoreEnvName,
  parseSecretAllowedHosts,
  type SecretStoreKind,
  type SecretStoreScope,
} from "./secret-store-validation.js";
import type { SecretStoreListInput, SecretStoreRow } from "./secret-store.types.js";

export { subscribeSecretStoreChanges } from "./secret-store-changes.js";

export {
  assertSecretStoreValue,
  normalizeSecretAllowedHosts,
  type SecretStoreKind,
  type SecretStoreScope,
} from "./secret-store-validation.js";
export {
  deleteSecretStoreEntry,
  updateSecretStoreAllowedHosts,
  writeSecretStoreEntry,
  writeSecretStoreEntries,
  writeSecretStoreEntryWithRollback,
  writeSecretStoreEntryForConfigRef,
  type SecretStoreBatchWriteParams,
  type SecretStoreWriteEntry,
  type SecretStoreWriteParams,
} from "./secret-store-mutations.js";

export {
  deleteHiddenGitHubSecretRecord,
  readHiddenGitHubSecretRecord,
  writeHiddenGitHubSecretRecord,
} from "./secret-store-hidden-github.js";
export {
  SECRET_STORE_ALLOWED_HOSTS_MAX,
  SECRET_STORE_VALUE_MAX_BYTES,
  SecretStoreValidationError,
} from "./secret-store-validation-error.js";

export type SecretStoreEntryMetadata = {
  name: string;
  kind: SecretStoreKind;
  scopeKind: "team" | "identity";
  scopeId: string;
  updatedAtMs: number;
  createdAtMs: number;
  updatedBy: string | null;
  allowedHosts?: string[];
  valuePreview?: string;
};

type SecretStoreEgressBinding = {
  name: string;
  sentinel: string;
  allowedHosts: string[];
};

export type SecretStoreExecEnvironment = {
  env?: Record<string, string>;
  secretSentinels?: Record<string, string>;
  secretEgressBindings?: SecretStoreEgressBinding[];
};

type SecretStoreReadError =
  | { code: "SECRET_STORE_NOT_FOUND"; message: string }
  | { code: "SECRET_STORE_INVALID_NAME"; message: string }
  | { code: "SECRET_STORE_UNAVAILABLE"; message: string; cause: unknown };

const log = createSubsystemLogger("secrets/store");

function toMetadata(row: SecretStoreRow): SecretStoreEntryMetadata {
  if (row.kind === "secret") {
    registerSecretValueForRedaction(row.value);
  }
  return {
    name: row.name,
    kind: row.kind as SecretStoreKind,
    scopeKind: row.scope_kind as "team" | "identity",
    scopeId: row.scope_id,
    updatedAtMs: normalizeSqliteNumber(row.updated_at_ms) ?? 0,
    createdAtMs: normalizeSqliteNumber(row.created_at_ms) ?? 0,
    updatedBy: row.updated_by,
    ...(row.kind === "secret" ? { allowedHosts: parseSecretAllowedHosts(row.allowed_hosts) } : {}),
    ...(row.kind === "env" ? { valuePreview: row.value } : {}),
  };
}

export async function listSecretStoreEntries(
  params: SecretStoreListInput & {
    database?: Pick<AurotroneStateDatabaseOptions, "path" | "env">;
    assertCurrent?: () => void;
  },
): Promise<SecretStoreEntryMetadata[]> {
  const context = captureAurotroneStateReadWorkerContext(params.database);
  const reply = await executeExistingAurotroneStateRead(
    { path: context.admission.databasePath, env: context.environment },
    {
      type: "secrets.metadata",
      input: {
        scope: { ...params.scope },
        includeDeleted: params.includeDeleted,
        redactedOnly: params.redactedOnly,
      },
    },
    { context, current: true },
  );
  const entries = (reply?.rows ?? []).map(toMetadata);
  context.admission.assertCurrent();
  params.assertCurrent?.();
  return entries;
}

export async function consumeGitHubSetupHandoff(params: {
  name: string;
}): Promise<string | undefined> {
  const context = captureAurotroneStateWorkerContext();
  const value = await executeAurotroneStateWorker(context, {
    type: "githubSetup.consume",
    input: { name: params.name, now: Date.now() },
  });
  if (value !== undefined) {
    registerSecretValueForRedaction(value);
  }
  return value;
}

export async function readSelectedSecretStoreEntries(params: {
  names: readonly string[];
  database?: Pick<AurotroneStateDatabaseOptions, "path" | "env">;
  assertCurrent?: () => void;
}): Promise<Array<{ name: string; value: string; allowedHosts: string[] }>> {
  const names = [...new Set(params.names)];
  for (const name of names) {
    assertSecretStoreEnvName(name);
  }
  const context = captureAurotroneStateReadWorkerContext(params.database);
  const reply = await executeExistingAurotroneStateRead(
    { path: context.admission.databasePath, env: context.environment },
    { type: "secrets.selected", input: { names } },
    { context, preferIndependentWarmRead: true },
  );
  context.admission.assertCurrent();
  params.assertCurrent?.();
  return (reply?.rows ?? []).map((row) => {
    if (isRedactedSecretValue(row.value)) {
      throw new Error(
        `Secret store entry "${row.name}" contains a redaction placeholder. Replace it with a real value.`,
      );
    }
    registerSecretValueForRedaction(row.value);
    return {
      name: row.name,
      value: row.value,
      allowedHosts: parseSecretAllowedHosts(row.allowed_hosts),
    };
  });
}

export async function readSecretStoreExecEnvironment(params: {
  includeSecretSentinels: boolean;
  excludeNames?: readonly string[];
  database?: Pick<AurotroneStateDatabaseOptions, "path" | "env">;
  context?: AurotroneStateWorkerContext;
}): Promise<SecretStoreExecEnvironment> {
  const context = params.context ?? captureAurotroneStateReadWorkerContext(params.database);
  const includeSecretSentinels = params.includeSecretSentinels;
  const reply = await executeExistingAurotroneStateRead(
    { path: context.admission.databasePath, env: context.environment },
    { type: "secrets.execEnvironment", input: { excludeNames: [...(params.excludeNames ?? [])] } },
    { context, preferIndependentWarmRead: true },
  );
  const rows = reply?.rows ?? [];
  for (const row of rows) {
    if (row.kind === "secret" && !isRedactedSecretValue(row.value)) {
      registerSecretValueForRedaction(row.value);
    }
  }
  context.admission.assertCurrent();
  const env: Record<string, string> = {};
  const secretSentinels: Record<string, string> = {};
  const secretEgressBindings: SecretStoreEgressBinding[] = [];
  for (const row of rows) {
    if (isRedactedSecretValue(row.value)) {
      log.warn(
        `Secret store entry "${row.name}" contains a redaction placeholder; excluded from the exec environment. Replace it with a real value, or run aurotrone doctor --fix for a Gateway token.`,
      );
      continue;
    }
    if (row.kind === "env") {
      env[row.name] = row.value;
      continue;
    }
    if (includeSecretSentinels) {
      const sentinel = sealSecretSentinel(row.value, { label: `exec-store:${row.name}` });
      secretSentinels[row.name] = sentinel;
      secretEgressBindings.push({
        name: row.name,
        sentinel,
        allowedHosts: parseSecretAllowedHosts(row.allowed_hosts),
      });
    }
  }
  return {
    ...(Object.keys(env).length > 0 ? { env } : {}),
    ...(Object.keys(secretSentinels).length > 0 ? { secretSentinels } : {}),
    ...(secretEgressBindings.length > 0 ? { secretEgressBindings } : {}),
  };
}

export async function readSecretStoreValue(params: {
  scope: SecretStoreScope;
  name: string;
  database?: Pick<AurotroneStateDatabaseOptions, "path" | "env">;
  context?: AurotroneStateWorkerContext;
  assertCurrent?: () => void;
}): Promise<Result<string, SecretStoreReadError>> {
  try {
    const name = params.name;
    assertSecretStoreEnvName(name);
    const context = params.context ?? captureAurotroneStateReadWorkerContext(params.database);
    const reply = await executeExistingAurotroneStateRead(
      { path: context.admission.databasePath, env: context.environment },
      { type: "secrets.value", input: { name } },
      { context, preferIndependentWarmRead: true },
    );
    const row = reply?.row;
    if (row?.kind === "secret") {
      registerSecretValueForRedaction(row.value);
    }
    context.admission.assertCurrent();
    params.assertCurrent?.();
    if (!row) {
      return err({
        code: "SECRET_STORE_NOT_FOUND",
        message: `Secret store entry "${name}" was not found.`,
      });
    }
    return ok(row.value);
  } catch (error) {
    if (error instanceof SecretStoreValidationError) {
      return err({ code: "SECRET_STORE_INVALID_NAME", message: error.message });
    }
    return err({
      code: "SECRET_STORE_UNAVAILABLE",
      message: "Secret store database is unavailable.",
      cause: error,
    });
  }
}

type ExpiryObservation = { dirty: boolean; result?: SecretStoreExpiryResult };
const expiryObservations = new Map<string, ExpiryObservation>();
subscribeSecretStoreChanges(({ databasePath }) => {
  const observation = expiryObservations.get(databasePath);
  if (observation) {
    observation.dirty = true;
  }
});
registerAurotroneStateDatabaseAsyncResource({
  async close() {
    const paths = [...expiryObservations.keys()];
    expiryObservations.clear();
    for (const path of paths) {
      publishSecretStoreChange(path);
    }
  },
});
registerAurotroneStateDatabaseLifecycleListener((event) => {
  if (event.kind !== "opened") {
    const observation = expiryObservations.get(event.path);
    if (observation) {
      observation.dirty = true;
      expiryObservations.delete(event.path);
    }
  }
});

export function getSecretStoreExpiryDeadline(): number | null | undefined {
  const observation = expiryObservations.get(resolveAurotroneStateSqlitePath());
  return observation?.dirty ? undefined : observation?.result?.nextExpiryAtMs;
}

export async function purgeExpiredSecretStoreEntries(
  params: { database?: Pick<AurotroneStateDatabaseOptions, "path" | "env"> } = {},
): Promise<number> {
  const context = captureAurotroneStateWorkerContext(params.database);
  const path = context.admission.databasePath;
  const cached = expiryObservations.get(path);
  if (
    cached &&
    !cached.dirty &&
    cached.result &&
    (cached.result.nextExpiryAtMs === null || Date.now() < cached.result.nextExpiryAtMs)
  ) {
    return 0;
  }
  const observation: ExpiryObservation = { dirty: false };
  expiryObservations.set(path, observation);
  try {
    const result = await executeAurotroneStateWorker(context, {
      type: "secrets.purge",
      input: captureSecretStoreExpiryCutoffs(),
    });
    if (result.removed > 0) {
      publishSecretStoreChange(path);
    }
    observation.result = result;
    return result.removed;
  } catch (error) {
    observation.dirty = true;
    throw error;
  }
}
