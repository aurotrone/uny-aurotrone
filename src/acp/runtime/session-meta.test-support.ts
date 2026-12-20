import { closeAurotroneAgentDatabasesAsync } from "../../state/aurotrone-agent-db.js";
import { closeAurotroneStateDatabaseAsync } from "../../state/aurotrone-state-db.js";
import { withTestDir } from "../../test-helpers/temp-dir.js";

export async function withAcpSessionTestDir<T>(
  options: Parameters<typeof withTestDir>[0],
  run: (dir: string) => Promise<T>,
): Promise<T> {
  return await withTestDir(options, async (dir) => {
    try {
      return await run(dir);
    } finally {
      await closeAurotroneAgentDatabasesAsync();
      await closeAurotroneStateDatabaseAsync();
    }
  });
}
