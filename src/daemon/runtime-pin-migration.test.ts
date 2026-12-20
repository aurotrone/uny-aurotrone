import { createHash } from "node:crypto";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { inspectServiceRuntimeIntent } from "../cli/daemon-cli/status.runtime-intent.js";
import { createConfigMachineStateStep } from "../infra/state-migrations.config-machine-state-step.js";
import * as temporaryState from "../infra/tmp-aurotrone-dir.js";
import {
  openAurotroneStateDatabase,
  runAurotroneStateWriteTransaction,
} from "../state/aurotrone-state-db.js";
import { resolveAurotroneStateSqlitePath } from "../state/aurotrone-state-db.paths.js";
import { withAurotroneTestState } from "../test-utils/aurotrone-test-state.js";
import {
  readDaemonRuntimePin,
  readDaemonRuntimePinMigrationPending,
  withDaemonRuntimePinMigration,
} from "./runtime-pin-state.js";
import { withDaemonRuntimePinStore } from "./runtime-pin-store.js";
import { createMockGatewayService } from "./service.test-helpers.js";

const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
afterEach(() => vi.restoreAllMocks());

describe("runtime pin migration before service resume", () => {
  it.each([
    { entry: "resume", malformed: false },
    { entry: "resume", malformed: true },
    { entry: "post-update Doctor", malformed: false },
  ])(
    "preserves stored intent through $entry (malformed=$malformed)",
    async ({ entry, malformed }) => {
      await withAurotroneTestState({ label: "runtime-pin-resume" }, async (state) => {
        withDaemonRuntimePinStore(state.env, true, () => undefined);
        openAurotroneStateDatabase({ env: state.env });
        vi.spyOn(process, "platform", "get").mockReturnValue("darwin");
        vi.spyOn(temporaryState, "resolvePreferredAurotroneTmpDir").mockReturnValue(state.stateDir);
        const env = { ...state.env, AUROTRONE_LAUNCHD_LABEL: "dev.aurotrone.migration-fixture" };
        const command = { programArguments: ["/fixture/node", "/fixture/aurotrone.mjs", "gateway"] };
        const pin = { runtime: "node", path: "/fixture/node" };
        const stateKey = `daemon-runtime-pin:${digest(["gateway", "darwin", env.AUROTRONE_LAUNCHD_LABEL, state.configPath])}`;
        const valueJson = malformed
          ? "{ malformed"
          : JSON.stringify({
              version: 1,
              pin,
              definition: digest([command.programArguments, null]),
            });
        runAurotroneStateWriteTransaction(
          ({ db }) => {
            db.prepare("INSERT INTO config_machine_state VALUES (?, ?, ?)").run(
              stateKey,
              valueJson,
              123,
            );
          },
          { env },
        );
        const service = createMockGatewayService();
        const status = () =>
          inspectServiceRuntimeIntent({
            kind: "gateway",
            service,
            command,
            env,
            serviceEnv: env,
            inspectionKnown: true,
          });

        if (entry === "resume") {
          expect(readDaemonRuntimePinMigrationPending(env)).toBe(true);
          expect((await status()).runtimeIntent).toEqual({
            status: "migrationPending",
            nextStep: "run aurotrone doctor",
          });
          expect(() => readDaemonRuntimePin({ kind: "gateway", env }, command)).toThrow(
            "migration pending",
          );
        }
        let admitted = false;
        const readMigratedPin = () => {
          admitted = true;
          expect(readDaemonRuntimePinMigrationPending(env)).toBe(false);
          const stored = withDaemonRuntimePinStore(env, false, (db) =>
            db
              .prepare(
                "SELECT value_json, updated_at_ms FROM daemon_runtime_pins WHERE state_key = ?",
              )
              .get(stateKey),
          );
          expect(stored).toEqual({ value_json: valueJson, updated_at_ms: 123 });
          if (malformed) {
            expect(() => readDaemonRuntimePin({ kind: "gateway", env }, command)).toThrow();
          } else {
            expect(readDaemonRuntimePin({ kind: "gateway", env }, command).pin).toEqual(pin);
          }
        };
        if (entry === "resume") {
          await withDaemonRuntimePinMigration(env, readMigratedPin);
        } else {
          const result = await createConfigMachineStateStep({
            config: {},
            configPath: state.configPath,
            configIncludedPaths: [],
            stateDir: state.stateDir,
            env,
          }).run();
          expect(result.warnings).toEqual([]);
          readMigratedPin();
        }
        expect(admitted).toBe(true);
        expect((await status()).runtimeIntent.status).toBe(malformed ? "unknown" : "known");
        const copied = entry === "resume";
        expect(
          runAurotroneStateWriteTransaction(
            ({ db }) =>
              db
                .prepare("SELECT state_key FROM config_machine_state WHERE state_key = ?")
                .get(stateKey),
            { env },
          ),
        ).toEqual(copied ? { state_key: stateKey } : undefined);
        expect(
          withDaemonRuntimePinStore(env, false, (db) =>
            db.prepare("SELECT source_state, phase FROM daemon_runtime_pin_migration").get(),
          ),
        ).toEqual({
          source_state: resolveAurotroneStateSqlitePath(env),
          phase: copied ? "copied" : "complete",
        });
      });
    },
  );

  it("treats another state root's complete receipt as pending", async () => {
    await withAurotroneTestState({ label: "runtime-pin-receipt-root" }, async (state) => {
      withDaemonRuntimePinStore(state.env, true, (db) => {
        db.prepare("INSERT INTO daemon_runtime_pin_migration VALUES (1, ?, 'complete', 1)").run(
          path.join(state.root, "other.sqlite"),
        );
      });
      expect(readDaemonRuntimePinMigrationPending(state.env)).toBe(true);
    });
  });

  it("does not admit the service callback when migration conflicts", async () => {
    await withAurotroneTestState({ label: "runtime-pin-conflict" }, async (state) => {
      vi.spyOn(temporaryState, "resolvePreferredAurotroneTmpDir").mockReturnValue(state.stateDir);
      runAurotroneStateWriteTransaction(
        ({ db }) => {
          db.prepare("INSERT INTO config_machine_state VALUES (?, ?, ?)").run(
            "daemon-runtime-pin:conflict",
            "source",
            1,
          );
        },
        { env: state.env },
      );
      withDaemonRuntimePinStore(state.env, true, (db) => {
        db.prepare("INSERT INTO daemon_runtime_pins VALUES (?, ?, ?)").run(
          "daemon-runtime-pin:conflict",
          "target",
          2,
        );
      });
      let admitted = false;
      await expect(
        withDaemonRuntimePinMigration(state.env, () => {
          admitted = true;
        }),
      ).rejects.toThrow("migration conflict");
      expect(admitted).toBe(false);
      expect(readDaemonRuntimePinMigrationPending(state.env)).toBe(true);
    });
  });
});
