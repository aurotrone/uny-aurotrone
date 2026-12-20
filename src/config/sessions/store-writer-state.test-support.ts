import { drainStoreWriterQueuesForTest } from "../../../test/helpers/promise.js";
import { drainAurotroneAgentWriteQueuesForTest } from "../../state/aurotrone-agent-write-admission.test-support.js";
import { WRITER_QUEUES } from "./store-writer-state.js";

export async function drainSessionStoreWriterQueuesForTest(): Promise<void> {
  await drainStoreWriterQueuesForTest(WRITER_QUEUES, "session store queue cleared for test");
  await drainAurotroneAgentWriteQueuesForTest();
}
