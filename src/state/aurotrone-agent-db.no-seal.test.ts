import { afterEach, expect, it } from "vitest";
import { useAutoCleanupTempDirTracker } from "../../test/helpers/temp-dir.js";
import { listDirectoryTreeStrictSync } from "../infra/directory-walk.js";
import {
  closeAurotroneAgentDatabasesAsync,
  openAurotroneAgentDatabase,
} from "./aurotrone-agent-db.js";
import {
  closeAurotroneStateDatabaseForTest,
  openAurotroneStateDatabase,
} from "./aurotrone-state-db.js";

const tempDirs = useAutoCleanupTempDirTracker(afterEach);

it("writes no clean-close sidecar when agent and state databases close cleanly", async () => {
  const env = { AUROTRONE_STATE_DIR: tempDirs.make("agent-no-seal-") };
  const agent = openAurotroneAgentDatabase({ agentId: "main", env });
  agent.db.exec("INSERT INTO auth_profile_state VALUES ('kept', '{}', 1)");
  openAurotroneStateDatabase({ env });
  await closeAurotroneAgentDatabasesAsync();
  closeAurotroneStateDatabaseForTest();

  const files = listDirectoryTreeStrictSync(env.AUROTRONE_STATE_DIR).map(
    ({ relativePath }) => relativePath,
  );
  expect(files.filter((file) => file.endsWith("aurotrone-agent.sqlite"))).toHaveLength(1);
  expect(files.filter((file) => file.endsWith(".seal"))).toEqual([]);
});
