import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import { getEnvironmentData } from "node:worker_threads";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as readiness from "../../cli/daemon-cli/restart-health-probe.js";
import { withUpdateDatabaseEngine } from "../../cli/update-cli/update-command-database-engine.js";
import {
  updateFinishCommand,
  updateMigrateCommand,
} from "../../cli/update-cli/update-command-migrate.js";
import * as doctorUi from "../../commands/doctor-ui.js";
import { defaultRuntime } from "../../runtime.js";
import { closeAurotroneStateDatabaseAsync } from "../../state/aurotrone-state-db.js";
import { withAurotroneTestState } from "../../test-utils/aurotrone-test-state.js";
import { dropPostgresTestSchemas } from "../postgres-sync/schema-cleanup.test-support.js";
import { listUpdateRuns } from "../update-run-reader.js";
import { installDatabaseProcessRole } from "./admission-scope.js";
import { resetDatabaseEngineSelectionForTest } from "./context.test-support.js";
import { withPostgresConnection } from "./postgres-store-metadata.js";

const configured: unknown = getEnvironmentData("aurotrone.test.state.conformance.connection");
const connection = typeof configured === "string" ? configured : undefined;

afterEach(() => vi.restoreAllMocks());

describe.skipIf(!connection)("externally supervised update on PostgreSQL state", () => {
  it("records the accepted update in PostgreSQL update history", async () => {
    const prefix = `finish_${randomUUID().replaceAll("-", "").slice(0, 12)}`;
    installDatabaseProcessRole("cli-oneshot");
    try {
      await withAurotroneTestState(
        {
          label: "postgres-update-finish",
          env: {
            AUROTRONE_DISABLE_BUNDLED_PLUGINS: "1",
            AUROTRONE_SUPERVISOR_MODE: "external",
            AUROTRONE_TEST_CLI_DSN: connection!,
          },
        },
        async (state) => {
          await state.writeConfig({
            database: {
              engine: "sqlite",
              families: { state: { engine: "postgres" } },
              postgres: {
                connection: { source: "env", provider: "default", id: "AUROTRONE_TEST_CLI_DSN" },
                schemaPrefix: prefix,
              },
            },
            plugins: { enabled: false },
          });
          vi.spyOn(doctorUi, "maybeRepairUiProtocolFreshness").mockResolvedValue();
          vi.spyOn(readiness, "waitForGatewayHttpReadiness").mockResolvedValue({
            healthz: null,
            readyz: null,
            coreReady: false,
          });
          const output = vi.spyOn(defaultRuntime, "writeJson").mockImplementation(() => {});
          const backupRoot = state.path("supervised-update", "native");
          await updateMigrateCommand(backupRoot);
          await closeAurotroneStateDatabaseAsync();
          const receipt = JSON.parse(await fs.readFile(`${backupRoot}.receipt.json`, "utf8"));

          resetDatabaseEngineSelectionForTest();
          await updateFinishCommand(backupRoot);
          await closeAurotroneStateDatabaseAsync();

          const result = output.mock.lastCall?.[0] as { status?: string; warning?: string };
          expect(result.status).toBe("finished");
          expect(result.warning ?? "").not.toContain("Update history or deferred inspections");
          await withUpdateDatabaseEngine(state.env, async () => {
            expect(listUpdateRuns({}, { env: state.env })).toEqual([
              expect.objectContaining({ runId: receipt.runId, status: "succeeded" }),
            ]);
            await closeAurotroneStateDatabaseAsync();
          });
        },
      );
    } finally {
      await withPostgresConnection({ connection: connection!, schemaPrefix: prefix }, (client) =>
        dropPostgresTestSchemas(client, prefix),
      );
    }
  });
});
