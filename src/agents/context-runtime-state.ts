import type { AurotroneConfig } from "../config/types.aurotrone.js";

const CONTEXT_WINDOW_RUNTIME_STATE_KEY = Symbol.for("aurotrone.contextWindowRuntimeState");

const globalState = globalThis as typeof globalThis & {
  [CONTEXT_WINDOW_RUNTIME_STATE_KEY]?: {
    loadPromise: Promise<void> | null;
    configuredConfig: AurotroneConfig | undefined;
  };
};

export const CONTEXT_WINDOW_RUNTIME_STATE = (globalState[CONTEXT_WINDOW_RUNTIME_STATE_KEY] ||= {
  loadPromise: null,
  configuredConfig: undefined,
});

export function beginContextWindowCacheRefresh(): void {
  CONTEXT_WINDOW_RUNTIME_STATE.loadPromise = null;
  CONTEXT_WINDOW_RUNTIME_STATE.configuredConfig = undefined;
}
