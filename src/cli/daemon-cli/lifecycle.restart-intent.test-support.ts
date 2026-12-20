import { vi } from "vitest";
import * as existingWrites from "../../state/aurotrone-state-db-existing-write.js";

export function beforeIntentWriteAdmission(operation: () => void) {
  const write = existingWrites.runExistingAurotroneStateWriteTransaction;
  vi.spyOn(existingWrites, "runExistingAurotroneStateWriteTransaction").mockImplementation(
    (mutate, options, contract) => {
      if (contract.operationLabel === "gateway.restart-intent.write") {
        operation();
      }
      return write(mutate, options, contract);
    },
  );
}
