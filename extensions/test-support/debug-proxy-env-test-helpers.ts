import { afterEach, vi } from "vitest";

const DEBUG_PROXY_ENV_KEYS = [
  "AUROTRONE_DEBUG_PROXY_ENABLED",
  "AUROTRONE_DEBUG_PROXY_SESSION_ID",
  "AUROTRONE_STATE_DIR",
] as const;

type DebugProxyEnvKey = (typeof DEBUG_PROXY_ENV_KEYS)[number];
type DebugProxyEnvSnapshot = Partial<Record<DebugProxyEnvKey, string | undefined>>;

function snapshotDebugProxyEnv(): DebugProxyEnvSnapshot {
  return Object.fromEntries(
    DEBUG_PROXY_ENV_KEYS.map((key) => [key, process.env[key]]),
  ) as DebugProxyEnvSnapshot;
}

function restoreDebugProxyEnv(snapshot: DebugProxyEnvSnapshot): void {
  for (const key of DEBUG_PROXY_ENV_KEYS) {
    const value = snapshot[key];
    if (value === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = value;
    }
  }
}

export function installDebugProxyTestResetHooks() {
  const originalFetch = globalThis.fetch;
  const originalProxyEnv = snapshotDebugProxyEnv();
  let priorProxyEnv = originalProxyEnv;

  afterEach(async () => {
    const { closeDebugProxyCaptureStore, finalizeDebugProxyCaptureAsync } =
      await import("aurotrone/plugin-sdk/proxy-capture");
    const { closeAurotroneStateDatabaseAsync, closeAurotroneStateDatabaseForTest } =
      await import("aurotrone/plugin-sdk/sqlite-runtime-testing");
    const errors: unknown[] = [];
    for (const cleanup of [
      finalizeDebugProxyCaptureAsync,
      closeDebugProxyCaptureStore,
      closeAurotroneStateDatabaseAsync,
      closeAurotroneStateDatabaseForTest,
    ]) {
      try {
        await cleanup();
      } catch (error) {
        errors.push(error);
      }
    }
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
    restoreDebugProxyEnv(priorProxyEnv);
    priorProxyEnv = originalProxyEnv;
    if (errors.length) {
      throw new AggregateError(errors, "Debug proxy test cleanup failed.");
    }
  });

  return {
    captureProxyEnv() {
      priorProxyEnv = snapshotDebugProxyEnv();
    },
    originalFetch,
  };
}
