import { expect, vi } from "vitest";
import { operatorMcpOAuthIdentity } from "../agents/mcp-oauth-identity.js";
import { resolveMcpOAuthAccessToken } from "../agents/mcp-oauth.js";
import { saveMcpOAuthAccessTokenForTest } from "../agents/mcp-oauth.test-support.js";
import type { HealthCheck } from "../flows/health-checks.js";
import { openNodeSqliteDatabase } from "../infra/node-sqlite.js";
import type { RuntimeEnv } from "../runtime.js";
import { closeAurotroneStateDatabaseByPathAsync } from "../state/aurotrone-state-db-cache.js";
import { resolveAurotroneStateSqlitePath } from "../state/aurotrone-state-db.paths.js";
import { captureAurotroneStateWorkerContext } from "../state/aurotrone-state-worker-context.js";
import { runAurotroneStateWorkerOperation } from "../state/aurotrone-state-worker-store.js";
import { withAurotroneTestState } from "../test-utils/aurotrone-test-state.js";
import { runDoctorLintCli } from "./doctor-lint.js";
import { snapshotDoctorLintSqliteFamily } from "./doctor-lint.test-support.js";

export async function verifyDoctorLintOAuthStateIsolation(
  runtime: RuntimeEnv,
  installHealthChecks: (checks: HealthCheck[]) => void,
): Promise<void> {
  await withAurotroneTestState({ prefix: "doctor-lint-oauth-" }, async (state) => {
    await state.writeConfig({});
    const identity = operatorMcpOAuthIdentity("oauth-proof", "https://mcp.example.test/rpc");
    await saveMcpOAuthAccessTokenForTest(identity, "stored-inspection-token-not-real");
    const databasePath = resolveAurotroneStateSqlitePath(state.env);
    await closeAurotroneStateDatabaseByPathAsync(databasePath);
    const lock = openNodeSqliteDatabase(databasePath);
    try {
      lock.exec("BEGIN IMMEDIATE; ROLLBACK");
      const before = snapshotDoctorLintSqliteFamily(databasePath);
      lock.exec("BEGIN IMMEDIATE");
      let resolvedToken: string | undefined;
      installHealthChecks([
        {
          id: "core/doctor/runtime-tool-schemas",
          kind: "core",
          description: "checks OAuth state ownership",
          async detect() {
            return await withDoctorLintOAuthWorker(databasePath, async () => {
              resolvedToken = await resolveMcpOAuthAccessToken({
                identity,
                acceptUnknownExpiry: true,
              });
              return [];
            });
          },
        },
      ]);
      const stdout = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
      try {
        const exitCode = await runDoctorLintCli(runtime, {
          json: true,
          onlyIds: ["core/doctor/runtime-tool-schemas"],
        });
        expect(exitCode, String(stdout.mock.calls.at(-1)?.[0])).toBe(0);
        const report = JSON.parse(String(stdout.mock.calls.at(-1)?.[0]));
        expect(report).toMatchObject({
          ok: true,
          checksRun: 1,
          findings: [],
        });
        expect(report.warnings ?? []).toEqual([]);
        expect(resolvedToken).toBe("stored-inspection-token-not-real");
        expect(lock.isOpen).toBe(true);
        expect(lock.isTransaction).toBe(true);
        lock.exec("ROLLBACK");
        expect(snapshotDoctorLintSqliteFamily(databasePath)).toEqual(before);
      } finally {
        stdout.mockRestore();
      }
    } finally {
      if (lock.isTransaction) {
        lock.exec("ROLLBACK");
      }
      lock.close();
      await closeAurotroneStateDatabaseByPathAsync(databasePath);
    }
  });
}

async function withDoctorLintOAuthWorker<T>(
  sourceDatabasePath: string,
  inspect: () => Promise<T>,
): Promise<T> {
  const context = captureAurotroneStateWorkerContext();
  expect(context.admission.databasePath).toBe(resolveAurotroneStateSqlitePath(process.env));
  expect(context.admission.databasePath).not.toBe(sourceDatabasePath);
  return await runAurotroneStateWorkerOperation(context, inspect);
}
