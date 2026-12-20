import { describe, expect, it, vi } from "vitest";
import { resolveGatewayStartupMaintenanceReason } from "../cli/gateway-cli/startup-maintenance.js";
import { SqliteIntegrityError } from "../infra/sqlite-integrity.js";
import { classifyAgentDatabaseFailure } from "../state/agent-database-admission.js";
import { AurotroneStateDatabaseSchemaMigrationRequiredError } from "../state/aurotrone-state-db-schema-migration-required.js";
import { rethrowStartupConfigFailure } from "./doctor-startup-migration-refusal.js";

describe("startup refusal handoff", () => {
  it("names the shared store and its recovery when native corruption stops startup", () => {
    const message = "SQLite integrity_check failed for state/aurotrone.sqlite: malformed";
    const damage = new SqliteIntegrityError(message, Object.assign(new Error(), { errcode: 779 }));
    const locked = new SqliteIntegrityError(
      "database is locked",
      Object.assign(new Error(), { errcode: 5 }),
    );
    using output = vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(() => rethrowStartupConfigFailure(locked)).toThrow(locked);
    expect(output).not.toHaveBeenCalled();
    expect(() => rethrowStartupConfigFailure(damage)).toThrow(
      expect.objectContaining({ code: 78, cause: damage }),
    );
    expect(output).toHaveBeenCalledWith(
      expect.stringMatching(
        /shared state database .*aurotrone\.sqlite is corrupt: .*malformed.*-wal.*-shm.*aurotrone doctor --fix.*aurotrone backup restore/,
      ),
    );
    expect(damage.message).toBe(message);
  });

  it("does not blame the shared store for a corrupt agent auth source", () => {
    const failure = new Error("shared auth detection failed", {
      cause: classifyAgentDatabaseFailure(
        "main",
        "/synthetic/agents/main/agent/aurotrone-agent.sqlite",
        Object.assign(new Error("database disk image is malformed"), { errcode: 11 }),
      ),
    });
    using output = vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(() => rethrowStartupConfigFailure(failure)).toThrow();
    expect(output.mock.calls.flat().join("\n")).not.toContain("shared state database");
  });

  it("does not blame the shared store for an unclassified agent store failure", () => {
    const failure = new Error(
      "SQLite integrity_check failed for /synthetic/agents/beta/agent/aurotrone-agent.sqlite: malformed",
      { cause: Object.assign(new Error("database disk image is malformed"), { errcode: 11 }) },
    );
    using output = vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(() => rethrowStartupConfigFailure(failure)).toThrow();
    expect(output.mock.calls.flat().join("\n")).not.toContain("shared state database");
  });

  it("preserves maintenance classification after the preflight exit", () => {
    const cause = new AurotroneStateDatabaseSchemaMigrationRequiredError(
      "audit-events-v2",
      "/synthetic/state/aurotrone.sqlite",
    );
    const output = vi.spyOn(console, "error").mockImplementation(() => undefined);
    let refusal: unknown;
    try {
      rethrowStartupConfigFailure(cause);
    } catch (error) {
      refusal = error;
    } finally {
      output.mockRestore();
    }
    expect(resolveGatewayStartupMaintenanceReason(refusal)).toBe("state database schema migration");
  });
});
