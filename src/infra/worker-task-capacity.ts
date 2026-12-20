import { createWorkerComputeCapacity } from "@aurotrone/worker-runtime";
import { resolveGlobalSingleton } from "../shared/global-singleton.js";
import { resolveWorkerComputeLimit } from "./worker-pool-sizing.js";

export {
  DEFAULT_WORKER_PENDING_TASKS,
  DEFAULT_WORKER_PENDING_BYTES,
} from "@aurotrone/worker-runtime";

export function getWorkerComputeCapacity() {
  return resolveGlobalSingleton(Symbol.for("aurotrone.workerComputeCapacity"), () =>
    createWorkerComputeCapacity(resolveWorkerComputeLimit()),
  );
}
