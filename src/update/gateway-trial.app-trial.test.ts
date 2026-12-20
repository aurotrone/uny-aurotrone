import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import * as updateWrites from "../infra/update-run-write.async.js";
import {
  closeAurotroneStateDatabaseAsync,
  closeAurotroneStateDatabaseForTest,
  openAurotroneStateDatabase,
} from "../state/aurotrone-state-db.js";
import { VERSION } from "../version.js";
import { announceReady } from "./gateway-trial.js";
import { readTrial, writeTrial, type Trial } from "./store.js";

let state: string | undefined;

afterEach(async () => {
  await closeAurotroneStateDatabaseAsync();
  closeAurotroneStateDatabaseForTest();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  if (state) {
    await fs.rm(state, { recursive: true, force: true });
  }
});

it("settles an app-published trial that has no update run", async () => {
  state = await fs.mkdtemp(path.join(os.tmpdir(), "aurotrone-app-trial-"));
  vi.stubEnv("AUROTRONE_STATE_DIR", state);
  vi.stubEnv("AUROTRONE_LAUNCHER_IPC", "");
  openAurotroneStateDatabase({ env: process.env });
  const recordVerification = vi.spyOn(updateWrites, "recordUpdateRunVerificationAsync");
  const trial: Trial = {
    v: 2,
    runId: "app-run",
    phase: "committed",
    target: "../runtime/new/lib/node_modules/aurotrone",
    previous: "../runtime/old/lib/node_modules/aurotrone",
    version: VERSION,
    attempts: 1,
    createdAt: Date.now(),
    outcome: { status: "succeeded", at: Date.now() },
  };
  await writeTrial(trial);
  await expect(announceReady(null)).resolves.toBeUndefined();
  expect(recordVerification).not.toHaveBeenCalled();
  expect(await readTrial()).toEqual(trial);
});
