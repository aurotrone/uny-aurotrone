import { resolveGlobalSingleton } from "./global-singleton.js";

const asyncHooks =
  typeof process === "undefined" ? undefined : process.getBuiltinModule?.("node:async_hooks");
const detachedAsyncContext = asyncHooks
  ? resolveGlobalSingleton(
      Symbol.for("aurotrone.detachedAsyncContext"),
      () => new asyncHooks.AsyncResource("aurotrone.detached-async-context"),
    )
  : undefined;

export function runInDetachedAsyncContext<T>(run: () => T): T {
  return detachedAsyncContext ? detachedAsyncContext.runInAsyncScope(run) : run();
}
