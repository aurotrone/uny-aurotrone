import { AsyncResource } from "node:async_hooks";

export function captureWorkerTaskContext(): <T>(operation: () => T) => T {
  const context = new AsyncResource("Aurotrone.WorkerTask");
  return (operation) => context.runInAsyncScope(operation);
}
