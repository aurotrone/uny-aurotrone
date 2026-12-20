import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, vi } from "vitest";
import { resetAgentRunRegistryForTest } from "../../infra/agent-run-registry.js";
import * as tmpDirOwner from "../../infra/tmp-aurotrone-dir.js";
import {
  closeAurotroneAgentDatabasesAsync,
  closeAurotroneAgentDatabasesForTest,
} from "../../state/aurotrone-agent-db.js";
import {
  createAurotroneTestState,
  type AurotroneTestState,
} from "../../test-utils/aurotrone-test-state.js";
import { enforceSqliteSessionHistoryDiskBudget } from "./session-history-eviction.js";

export function installHistoryBudgetState(
  prefix: string,
  setup: (state: AurotroneTestState, tempDir: string, storePath: string) => void,
  overrideTmp = true,
) {
  let state: AurotroneTestState;
  let storePath: string;
  beforeEach(async () => {
    state = await createAurotroneTestState({ prefix, layout: "state-only" });
    if (overrideTmp) {
      vi.spyOn(tmpDirOwner, "resolvePreferredAurotroneTmpDir").mockReturnValue(state.root);
    }
    const tempDir = state.sessionsDir();
    fs.mkdirSync(tempDir, { recursive: true });
    storePath = path.join(tempDir, "sessions.json");
    setup(state, tempDir, storePath);
  });
  afterEach(async () => {
    resetAgentRunRegistryForTest();
    vi.restoreAllMocks();
    await enforceSqliteSessionHistoryDiskBudget({
      storePath,
      mode: "warn",
      maintenance: { maxDiskBytes: null, highWaterBytes: null },
    });
    await closeAurotroneAgentDatabasesAsync();
    closeAurotroneAgentDatabasesForTest();
    await state.cleanup();
  });
}
