import { SQLITE_SESSION_WRITER_QUEUES } from "./aurotrone-agent-write-admission-state.js";

export async function drainAurotroneAgentWriteQueuesForTest(
  ownsPath: (storePath: string) => boolean = () => true,
): Promise<void> {
  while (true) {
    const drains = [...SQLITE_SESSION_WRITER_QUEUES].flatMap(([storePath, queue]) =>
      ownsPath(storePath) && queue.drainPromise ? [queue.drainPromise] : [],
    );
    if (drains.length === 0) {
      return;
    }
    await Promise.all(drains);
  }
}
