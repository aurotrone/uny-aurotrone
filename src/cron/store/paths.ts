import path from "node:path";
import { sha256Hex } from "@aurotrone/normalization-core/node-crypto";
import { asOptionalRecord } from "@aurotrone/normalization-core/record-coerce";
import { cloneEnvWithPlatformSemantics } from "../../config/config-env-vars.js";
import { expandHomePrefix } from "../../infra/home-dir.js";
import type { EngineConnection } from "../../infra/sql-connection.js";
import {
  readCronDefaultStoreBindingInDatabase,
  readCronStorePartitionInventoryInDatabase,
  resolveUnboundCronDefaultStoreKey,
} from "../../state/aurotrone-state-db-cron-identity-migration.js";
import { executeExistingAurotroneStateRead } from "../../state/aurotrone-state-db-readonly.js";
import { captureAurotroneStateWorkerContext } from "../../state/aurotrone-state-worker-context.js";
import type { AurotroneStateWorkerContext } from "../../state/aurotrone-state-worker-context.types.js";
import { runAurotroneStateWorkerOperation } from "../../state/aurotrone-state-worker-store.js";
import { resolveConfigDir } from "../../utils.js";
import {
  readCronStoreStatePath,
  readCronStoreStatePathAsync,
  readCronStoreStatePathInDatabase,
} from "./config-state.js";
import { CronStoreSelectionRequiredError } from "./selection-error.js";
import type { CronStoreSelection } from "./selection.types.js";

export type { CronStoreSelection } from "./selection.types.js";

export const CRON_DEFERRED_NOTICE_OWNER = "core:cron-deferred-notices";

export function cronDeferredNoticeKey(storeKey: string, jobId: string) {
  return sha256Hex(JSON.stringify([storeKey, jobId]));
}

function resolveDefaultCronDir(env: NodeJS.ProcessEnv): string {
  return path.join(resolveConfigDir(env), "cron");
}

export function resolveDefaultCronStorePath(env: NodeJS.ProcessEnv): string {
  return path.join(resolveDefaultCronDir(env), "jobs.json");
}

export function requireCronStoreSelection(selection: CronStoreSelection) {
  if (selection.status === "unresolved") {
    throw new CronStoreSelectionRequiredError(selection);
  }
  return selection;
}

export function resolveCronStoreSelectionInDatabase(
  db: EngineConnection,
  storePath: string | undefined,
  env: NodeJS.ProcessEnv = process.env,
  defaultStorePath = resolveDefaultCronStorePath(env),
): CronStoreSelection {
  const selected = storePath?.trim() || readCronStoreStatePathInDatabase(db);
  const displayPath = selected ? resolveSelectedCronJobsStorePath(selected, env) : defaultStorePath;
  if (displayPath !== defaultStorePath) {
    return { status: "ready", storeKey: displayPath, storePath: displayPath };
  }
  const binding = readCronDefaultStoreBindingInDatabase(db);
  if (binding.status === "ready") {
    return { status: "ready", storeKey: binding.storeKey, storePath: displayPath };
  }
  const partitions = readCronStorePartitionInventoryInDatabase(db);
  if (binding.status === "absent") {
    const storeKey = resolveUnboundCronDefaultStoreKey(partitions, defaultStorePath);
    if (storeKey !== undefined) {
      return { status: "ready", storeKey, storePath: displayPath };
    }
  }
  const inventory = partitions.length
    ? partitions.map((partition) => JSON.stringify(partition)).join("; ")
    : "(no persisted cron partitions)";
  return {
    status: "unresolved",
    storePath: displayPath,
    partitions,
    message: `Default cron partition selection is unresolved; cron is paused. Run aurotrone doctor --fix in an interactive terminal and complete the "Select the default cron partition" selection step. Partition inventory: ${inventory}`,
  };
}

export function resolveCronStoreKeyInDatabase(
  db: EngineConnection,
  storePath: string | undefined,
  env: NodeJS.ProcessEnv = process.env,
): string {
  return requireCronStoreSelection(resolveCronStoreSelectionInDatabase(db, storePath, env))
    .storeKey;
}

const preparedDefaultSelections = new WeakMap<
  AurotroneStateWorkerContext["admission"],
  Map<string, Promise<CronStoreSelection>>
>();

export async function resolveCronStoreSelectionAsync(
  storePath?: string,
  env: NodeJS.ProcessEnv = process.env,
  context = captureAurotroneStateWorkerContext({ env }),
): Promise<CronStoreSelection> {
  const defaultStorePath = resolveDefaultCronStorePath(env);
  const selected = storePath?.trim();
  const explicitPath = selected ? resolveSelectedCronJobsStorePath(selected, env) : undefined;
  if (explicitPath && explicitPath !== defaultStorePath) {
    context.admission.assertCurrent();
    return { status: "ready", storeKey: explicitPath, storePath: explicitPath };
  }
  let prepared = preparedDefaultSelections.get(context.admission);
  const previous = explicitPath ? prepared?.get(defaultStorePath) : undefined;
  if (previous) {
    const selection = await previous;
    context.admission.assertCurrent();
    return selection;
  }
  const resolve = async (): Promise<CronStoreSelection> => {
    const reply = await executeExistingAurotroneStateRead(
      { path: context.admission.databasePath, env },
      {
        type: "automationProactive.storeSelection",
        input: { storePath: explicitPath, defaultStorePath },
      },
      { context, current: true },
    );
    context.admission.assertCurrent();
    if (!reply) {
      return { status: "ready", storeKey: defaultStorePath, storePath: defaultStorePath };
    }
    if (!reply.ok || reply.type !== "automationProactive.storeSelection") {
      throw new Error("Cron selection did not return its admitted snapshot");
    }
    return reply.selection;
  };
  const pending = resolve();
  if (explicitPath) {
    if (!prepared) {
      prepared = new Map();
      preparedDefaultSelections.set(context.admission, prepared);
    }
    const cache = prepared;
    cache.set(defaultStorePath, pending);
    void pending.then(
      (selection) => {
        if (selection.status !== "ready") {
          cache.delete(defaultStorePath);
        }
      },
      () => cache.delete(defaultStorePath),
    );
  }
  return pending;
}

export async function resolveCronStoreKeyAsync(
  storePath?: string,
  env: NodeJS.ProcessEnv = process.env,
  context?: AurotroneStateWorkerContext,
): Promise<string> {
  return requireCronStoreSelection(await resolveCronStoreSelectionAsync(storePath, env, context))
    .storeKey;
}

const preparedStoreKeys = new WeakMap<
  AurotroneStateWorkerContext["admission"],
  Map<string, Promise<string>>
>();

export async function prepareMutableCronStoreKey(
  storePath: string,
  context: AurotroneStateWorkerContext,
  environment: NodeJS.ProcessEnv = process.env,
): Promise<string> {
  const env = cloneEnvWithPlatformSemantics(environment);
  const selectedPath = storePath?.trim()
    ? resolveSelectedCronJobsStorePath(storePath, env)
    : undefined;
  const selectionKey = JSON.stringify([selectedPath, resolveDefaultCronStorePath(env)]);
  context.admission.assertCurrent();
  let prepared = preparedStoreKeys.get(context.admission);
  if (!prepared) {
    prepared = new Map();
    preparedStoreKeys.set(context.admission, prepared);
  }
  let pending = prepared.get(selectionKey);
  if (!pending) {
    pending = (async () => {
      await runAurotroneStateWorkerOperation(context, async () => {});
      return resolveCronStoreKeyAsync(selectedPath, env, context);
    })();
    prepared.set(selectionKey, pending);
    void pending.catch(() => prepared.delete(selectionKey));
  }
  const key = await pending;
  context.admission.assertCurrent();
  return key;
}

export function resolveCronJobsStorePath(
  storePath?: string,
  env: NodeJS.ProcessEnv = process.env,
  stateEnv: NodeJS.ProcessEnv = env,
) {
  const selected = storePath?.trim() || readCronStoreStatePath(stateEnv);
  return resolveSelectedCronJobsStorePath(selected, env);
}

function resolveSelectedCronJobsStorePath(selected: string | undefined, env: NodeJS.ProcessEnv) {
  if (selected) {
    const raw = selected.trim();
    if (raw.startsWith("~")) {
      return path.resolve(expandHomePrefix(raw, { env }));
    }
    return path.resolve(raw);
  }
  return resolveDefaultCronStorePath(env);
}

export function resolveCronJobsStorePathFromConfig(
  cfg: { cron?: unknown },
  env: NodeJS.ProcessEnv = process.env,
  stateEnv: NodeJS.ProcessEnv = env,
): string {
  const store = asOptionalRecord(cfg.cron)?.store;
  return resolveCronJobsStorePath(typeof store === "string" ? store : undefined, env, stateEnv);
}

export async function resolveCronJobsStorePathAsync(
  storePath?: string,
  env: NodeJS.ProcessEnv = process.env,
  stateEnv: NodeJS.ProcessEnv = env,
): Promise<string> {
  const selected = storePath?.trim() || (await readCronStoreStatePathAsync(stateEnv));
  return resolveSelectedCronJobsStorePath(selected, env);
}

export async function resolveCronJobsStorePathFromConfigAsync(
  cfg: { cron?: unknown },
  env: NodeJS.ProcessEnv = process.env,
  stateEnv: NodeJS.ProcessEnv = env,
): Promise<string> {
  const store = asOptionalRecord(cfg.cron)?.store;
  return resolveCronJobsStorePathAsync(
    typeof store === "string" ? store : undefined,
    env,
    stateEnv,
  );
}
