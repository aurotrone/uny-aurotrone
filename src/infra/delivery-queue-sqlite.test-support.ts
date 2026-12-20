import { openAurotroneStateDatabase } from "../state/aurotrone-state-db.js";
import {
  loadDeliveryQueueEntryInDatabase,
  type DeliveryQueueReadMode,
  type UpsertDeliveryQueueEntryParams,
} from "./delivery-queue-sqlite-bound.js";
import {
  getDeliveryQueueEntryOwnersInDatabase,
  upsertDeliveryQueueEntryInDatabase,
} from "./delivery-queue-sqlite.kernel.js";
import {
  resolveDeliveryQueueStateEnv,
  type DeliveryQueueStateContext,
} from "./delivery-queue-state-context.js";

export function loadDeliveryQueueEntry(
  queueName: string,
  id: string,
  stateDir?: string,
  mode: DeliveryQueueReadMode = "pending",
  context?: DeliveryQueueStateContext,
) {
  return loadDeliveryQueueEntryInDatabase(
    openAurotroneStateDatabase({ env: resolveDeliveryQueueStateEnv(stateDir, context) }),
    queueName,
    id,
    mode,
  );
}

export function getDeliveryQueueEntryStatus(queueName: string, id: string, stateDir?: string) {
  return getDeliveryQueueEntryOwnersInDatabase(
    openAurotroneStateDatabase({ env: resolveDeliveryQueueStateEnv(stateDir) }),
    [queueName],
    id,
  ).get(queueName)?.status;
}

export function seedDeliveryQueueEntry(params: UpsertDeliveryQueueEntryParams): boolean {
  return upsertDeliveryQueueEntryInDatabase(
    params,
    openAurotroneStateDatabase({ env: resolveDeliveryQueueStateEnv(params.stateDir) }),
  );
}
