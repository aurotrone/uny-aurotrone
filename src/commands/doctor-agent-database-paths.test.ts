import { afterEach, expect, it } from "vitest";
import { useAutoCleanupTempDirTracker } from "../../test/helpers/temp-dir.js";
import {
  closeAurotroneAgentDatabasesAsync,
  openAurotroneAgentDatabase,
} from "../state/aurotrone-agent-db.js";
import {
  closeAurotroneStateDatabaseAsync,
  closeAurotroneStateDatabaseForTest,
} from "../state/aurotrone-state-db.js";
import { listSqliteSidecars } from "../test-utils/store-snapshot.test-support.js";
import { noteDoctorAgentDatabasePathHealth } from "./doctor-agent-database-paths.js";

const tempDirs = useAutoCleanupTempDirTracker(afterEach);

afterEach(async () => {
  await closeAurotroneAgentDatabasesAsync();
  await closeAurotroneStateDatabaseAsync();
});

it("takes the repair's write path for a registry no connection holds, leaving no sidecars", async () => {
  const root = tempDirs.make("aurotrone-doctor-agent-paths-");
  const env = { AUROTRONE_STATE_DIR: root } as NodeJS.ProcessEnv;
  openAurotroneAgentDatabase({ agentId: "main", env });
  await closeAurotroneAgentDatabasesAsync();
  await closeAurotroneStateDatabaseAsync();
  expect(listSqliteSidecars(root)).toEqual([]);

  expect(noteDoctorAgentDatabasePathHealth({ env, shouldRepair: true })).toEqual([]);
  closeAurotroneStateDatabaseForTest();

  expect(listSqliteSidecars(root)).toEqual([]);
});
