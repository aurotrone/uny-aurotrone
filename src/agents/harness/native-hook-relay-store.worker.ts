import { requestSqliteWorkerOperationAdmission } from "../../infra/sqlite-worker-operation-admission.js";
import type { AurotroneStateDatabase } from "../../state/aurotrone-state-db-contract.js";
import { withAurotroneStateDatabaseReadOnly } from "../../state/aurotrone-state-db-readonly.js";
import { runAurotroneStateWriteTransaction } from "../../state/aurotrone-state-db.js";
import type {
  WorkerOperationContext,
  WorkerOperationHandlers,
} from "../../state/worker-operation-registry.js";
import * as store from "./native-hook-relay-store.kernel.js";

function relayMutation<Input, Output>(
  mutate: (database: AurotroneStateDatabase, input: Input) => Output,
  requiresAdmission = false,
) {
  return (input: Input, { open, stateOptions }: WorkerOperationContext): Output =>
    runAurotroneStateWriteTransaction(
      (database) => {
        if (requiresAdmission) {
          requestSqliteWorkerOperationAdmission({ stage: "transaction", facts: undefined });
        }
        return mutate(database, input);
      },
      { database: open(), ...stateOptions() },
    );
}

export const nativeHookRelayOperations = {
  "nativeHookRelay.read": (input: { relayId: string }, { stateOptions }) =>
    withAurotroneStateDatabaseReadOnly(
      (database) =>
        store.readNativeHookRelayBridgeRecordFromDatabase({ database, relayId: input.relayId }),
      stateOptions(),
    ),
  "nativeHookRelay.listRecords": (_input: undefined, { open }) =>
    store.listNativeHookRelayBridgeRecordsInDatabase(open()),
  "nativeHookRelay.write": relayMutation(store.writeNativeHookRelayBridgeRecordInDatabase, true),
  "nativeHookRelay.renew": relayMutation(
    store.renewOrRestoreNativeHookRelayBridgeRecordInDatabase,
    true,
  ),
  "nativeHookRelay.deleteOwned": relayMutation(
    store.deleteNativeHookRelayBridgeRecordIfOwnedInDatabase,
  ),
  "nativeHookRelay.prune": relayMutation(
    (database, input: { candidates: store.NativeHookRelayBridgePruneCandidate[]; nowMs: number }) =>
      store.pruneNativeHookRelayBridgeRecordsInDatabase(database, input.candidates, input.nowMs),
  ),
} satisfies WorkerOperationHandlers;
