import { afterEach, describe, expect, it, vi } from "vitest";
import * as sqliteQueries from "../infra/kysely-sync.js";
import {
  closeAurotroneStateDatabaseAsync,
  openAurotroneStateDatabase,
} from "../state/aurotrone-state-db.js";
import { withTestDir } from "../test-helpers/temp-dir.js";
import { appendSystemAgentAuditEntry, SYSTEM_AGENT_AUDIT_STORE_LABEL } from "./audit.js";
import { listSystemAgentAuditEntriesForTests } from "./audit.test-support.js";

describe("Aurotrone audit log", () => {
  afterEach(async () => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    await closeAurotroneStateDatabaseAsync();
  });

  it("writes records into shared SQLite state", async () => {
    await withTestDir({ prefix: "aurotrone-audit-" }, async (tempDir) => {
      vi.stubEnv("AUROTRONE_STATE_DIR", tempDir);
      openAurotroneStateDatabase();
      const queries = vi.spyOn(sqliteQueries, "executeSqliteQuerySync");
      const singleQueries = vi.spyOn(sqliteQueries, "executeSqliteQueryTakeFirstSync");

      const auditStore = await appendSystemAgentAuditEntry({
        operation: "config.setDefaultModel",
        summary: "Set default model to openai/gpt-5.2",
        configHashBefore: "before",
        configHashAfter: "after",
      });

      expect(auditStore).toBe(SYSTEM_AGENT_AUDIT_STORE_LABEL);
      expect(queries).not.toHaveBeenCalled();
      expect(singleQueries).not.toHaveBeenCalled();
      const records = listSystemAgentAuditEntriesForTests();
      expect(records).toHaveLength(1);
      const entry = records[0]?.value;
      expect(entry).toBeDefined();
      if (!entry) {
        throw new Error("expected persisted system-agent audit entry");
      }
      expect(entry.operation).toBe("config.setDefaultModel");
      expect(entry.summary).toBe("Set default model to openai/gpt-5.2");
      expect(entry.configHashBefore).toBe("before");
      expect(entry.configHashAfter).toBe("after");
    });
  });
});
