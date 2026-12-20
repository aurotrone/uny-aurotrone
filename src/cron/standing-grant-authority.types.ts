import type { AurotroneStateWorkerContext } from "../state/aurotrone-state-worker-context.types.js";
import type { CronRunReceiptHandle } from "./store/run-receipt.types.js";

export type CronStandingGrantAuthority = {
  context: AurotroneStateWorkerContext;
  handle: CronRunReceiptHandle;
  assertCurrent: () => void;
};
