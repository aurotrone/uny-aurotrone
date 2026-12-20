import { AsyncLocalStorage } from "node:async_hooks";
import path from "node:path";
import { cloneEnvWithPlatformSemantics } from "../config/config-env-vars.js";
import { resolveStateDir } from "../config/state-dir.js";
import type { DatabasePathIdentity } from "../infra/sqlite-worker-identity.js";
import { isStateDatabaseReadAdmissionInvalidatedError } from "./aurotrone-state-db-async-lifecycle.js";
import {
  captureAurotroneStateDatabaseReadAdmission,
  openAuroStateDatabaseCache,
} from "./aurotrone-state-db-cache.js";
import { resolveAurotroneStateSqlitePath } from "./aurotrone-state-db.paths.js";
import {
  captureAurotroneStateReadContextWithAdmission,
  captureAurotroneStateReadWorkerContextWithAdmission,
  captureAurotroneStateWorkerContextWithAdmission,
} from "./aurotrone-state-worker-context.capture.js";
import type { AurotroneStateWorkerContext } from "./aurotrone-state-worker-context.types.js";

export type AurotroneStateReadContext = ReturnType<
  typeof captureAurotroneStateReadContextWithAdmission
>;

export function captureAurotroneStateReadContext(
  pathname = resolveAurotroneStateSqlitePath(),
  preparedIdentity?: DatabasePathIdentity,
): AurotroneStateReadContext {
  return captureAurotroneStateReadContextWithAdmission(
    pathname,
    captureAurotroneStateDatabaseReadAdmission,
    openAuroStateDatabaseCache.getKnownAurotroneStateDatabaseIdentity,
    preparedIdentity,
  );
}

export function captureAurotroneStateReadWorkerContext(
  options: { path?: string; env?: NodeJS.ProcessEnv } = {},
): AurotroneStateWorkerContext {
  return captureAurotroneStateReadWorkerContextWithAdmission(
    options,
    captureAurotroneStateDatabaseReadAdmission,
    openAuroStateDatabaseCache.getKnownAurotroneStateDatabaseIdentity,
  );
}

export function prepareAurotroneStateReadSource(input: { path: string; env?: NodeJS.ProcessEnv }) {
  const env = cloneEnvWithPlatformSemantics(input.env ?? process.env);
  env.AUROTRONE_STATE_DIR = resolveStateDir(env);
  const options = { path: path.resolve(input.path), env };
  const inSourceContext = AsyncLocalStorage.snapshot();
  const original = captureAurotroneStateReadContext(options.path);
  let context = original;
  let worker: AurotroneStateWorkerContext | undefined;

  const refresh = () => {
    original.maintenanceScope?.assertAdmission();
    if (!original.admission.identity.key.startsWith("file:")) {
      original.admission.assertCurrent();
    }
    const next = captureAurotroneStateReadContext(options.path);
    const source = original.admission.identity;
    if (
      next.admission.identity.key !== source.key ||
      next.admission.identity.birthtime !== source.birthtime ||
      next.maintenanceScope !== original.maintenanceScope ||
      next.existingSchemaPath !== original.existingSchemaPath ||
      next.gatewayServiceInstallation !== original.gatewayServiceInstallation
    ) {
      throw new Error("Prepared state read source changed before read admission");
    }
    return (context = next);
  };
  const current = () => {
    context.maintenanceScope?.assertAdmission();
    try {
      context.admission.assertCurrent();
      if (context.admission.identity.key.startsWith("file:")) {
        return context;
      }
    } catch (error) {
      if (!isStateDatabaseReadAdmissionInvalidatedError(error)) {
        throw error;
      }
    }
    return inSourceContext(refresh);
  };
  const prepareWorker = () => {
    const next = refresh();
    worker ??= captureAurotroneStateWorkerContext(options);
    if (worker.admission !== next.admission) {
      worker = { ...worker, ...next };
    }
    return worker;
  };
  return {
    current,
    workerContext: () => inSourceContext(prepareWorker),
    withCurrent<T>(consume: (context: AurotroneStateWorkerContext) => T): T {
      return inSourceContext(() => consume(prepareWorker()));
    },
  };
}

export function captureAurotroneStateWorkerContext(
  options: Parameters<typeof captureAurotroneStateWorkerContextWithAdmission>[0] = {},
): AurotroneStateWorkerContext {
  return captureAurotroneStateWorkerContextWithAdmission(
    options,
    captureAurotroneStateDatabaseReadAdmission,
    openAuroStateDatabaseCache.getKnownAurotroneStateDatabaseIdentity,
  );
}
