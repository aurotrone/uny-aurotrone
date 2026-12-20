import { vi } from "vitest";
import * as stateWorker from "../../state/aurotrone-state-worker-store.js";
import type { DomainScope } from "../../state/aurotrone-state-worker-store.types.js";

type OperationOptions = Parameters<typeof stateWorker.runAurotroneStateWorkerOperation>[2];

export function interceptWorktreeWorkerOperation(
  intercept: (execute: DomainScope["execute"]) => DomainScope["execute"],
  configure?: (options: OperationOptions) => OperationOptions,
) {
  const run = stateWorker.runAurotroneStateWorkerOperation;
  return vi
    .spyOn(stateWorker, "runAurotroneStateWorkerOperation")
    .mockImplementation((context, operation, options) =>
      run(
        context,
        (scope) => operation({ execute: intercept(scope.execute.bind(scope)) }),
        configure ? configure(options) : options,
      ),
    );
}
