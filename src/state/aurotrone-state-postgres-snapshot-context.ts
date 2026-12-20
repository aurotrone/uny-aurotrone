import { AsyncLocalStorage } from "node:async_hooks";
import { resolveGlobalSingleton } from "../shared/global-singleton.js";

export const postgresStateReadSnapshot = resolveGlobalSingleton(
  Symbol.for("aurotrone.postgresStateReadSnapshot"),
  () => new AsyncLocalStorage<{ path: string; snapshot: string }>(),
);
