import { readGlobalSingleton } from "../shared/global-singleton.js";

export function resetStickySessionFallbacksForTest(): void {
  const stickyFallbacks = readGlobalSingleton(Symbol.for("aurotrone.stickySessionFallbacks")) as
    | Map<unknown, unknown>
    | undefined;
  stickyFallbacks?.clear();
}
