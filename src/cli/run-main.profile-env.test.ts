import { existsSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useAutoCleanupTempDirTracker } from "../../test/helpers/temp-dir.js";
import type { prepareDoctorDatabasePreflight } from "../commands/doctor-database-preflight.js";
import {
  finalizeDebugProxyCaptureAsync,
  initializeDebugProxyCaptureAsync,
} from "../proxy-capture/runtime.js";
import { ExitError } from "../runtime.js";
import { closeAurotroneStateDatabaseAsync } from "../state/aurotrone-state-db-cache.js";
import { resolveAurotroneStateSqlitePath } from "../state/aurotrone-state-db.paths.js";
import { captureEnv, deleteTestEnvValue, setTestEnvValue } from "../test-utils/env.js";
import { runCliWithExitFinalization } from "./one-shot-exit.js";

const startup = vi.hoisted(() => ({
  readConfig: vi.fn(async () => ({ proxy: { selected: "synthetic" } })),
  loadDotEnv: vi.fn(() => process.env.AUROTRONE_PROFILE),
  prepareDatabase: vi.fn(async () => {}),
  startProxy: vi.fn(async () => null),
  ensurePath: vi.fn(),
  ensureDispatcher: vi.fn(),
  route: vi.fn(async () => true),
  schemas: { incompatible: [], indeterminate: [] },
  prepareDoctorDatabasePreflight: vi.fn<typeof prepareDoctorDatabasePreflight>(),
  runDoctorHealthFlow: vi.fn(),
}));

vi.mock("../commands/doctor-database-preflight.js", () => ({
  prepareDoctorDatabasePreflight: startup.prepareDoctorDatabasePreflight,
}));
vi.mock("../flows/doctor-health.js", () => ({
  runDoctorHealthFlow: startup.runDoctorHealthFlow,
}));
vi.mock("./program/preaction.js", () => ({ registerPreActionHooks() {} }));

// mock-isolation: This suite tests dispatch ordering; engine routing has separate boundary coverage.
vi.mock("./database-engine-selection.js", () => ({
  prepareCliDatabaseEngine: startup.prepareDatabase,
}));

vi.mock("../config/io.js", () => ({
  readSourceConfigBestEffort: startup.readConfig,
  readBestEffortConfig: startup.readConfig,
}));

vi.mock("../infra/net/proxy/proxy-lifecycle.js", () => ({
  startProxy: startup.startProxy,
}));

vi.mock("../infra/net/proxy-env.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../infra/net/proxy-env.js")>()),
  hasEnvHttpProxyAgentConfigured: () => true,
}));

vi.mock("../infra/net/undici-global-dispatcher.js", () => ({
  ensureGlobalUndiciEnvProxyDispatcher: startup.ensureDispatcher,
}));

vi.mock("./dotenv.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./dotenv.js")>()),
  loadCliDotEnv: startup.loadDotEnv,
}));

vi.mock("../infra/env.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../infra/env.js")>()),
  normalizeEnv: vi.fn(),
}));

vi.mock("../infra/runtime-guard.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../infra/runtime-guard.js")>()),
  assertSupportedRuntime: vi.fn(async () => {}),
}));

vi.mock("../infra/path-env.js", () => ({
  ensureAurotroneCliOnPath: startup.ensurePath,
}));

vi.mock("./route.js", () => ({
  tryRouteCli: startup.route,
}));

vi.mock("./windows-argv.js", () => ({
  normalizeWindowsArgv: (argv: string[]) => argv,
}));

import { runCli } from "./run-main.js";

describe("runCli environment and passive startup", () => {
  const tempDirs = useAutoCleanupTempDirTracker(afterEach);
  const envSnapshot = captureEnv([
    "AUROTRONE_UPDATE_IN_PROGRESS",
    "AUROTRONE_PROFILE",
    "AUROTRONE_STATE_DIR",
    "AUROTRONE_CONFIG_PATH",
    "AUROTRONE_CONTAINER",
    "AUROTRONE_CLI_CONTAINER_BYPASS",
    "AUROTRONE_GATEWAY_PORT",
    "AUROTRONE_GATEWAY_URL",
    "AUROTRONE_GATEWAY_TOKEN",
    "AUROTRONE_GATEWAY_PASSWORD",
  ]);

  beforeEach(() => {
    vi.clearAllMocks();
    deleteTestEnvValue("AUROTRONE_UPDATE_IN_PROGRESS");
    startup.prepareDoctorDatabasePreflight.mockResolvedValue(startup.schemas);
    deleteTestEnvValue("AUROTRONE_PROFILE");
    deleteTestEnvValue("AUROTRONE_STATE_DIR");
    deleteTestEnvValue("AUROTRONE_CONFIG_PATH");
    deleteTestEnvValue("AUROTRONE_CONTAINER");
    deleteTestEnvValue("AUROTRONE_GATEWAY_PORT");
    deleteTestEnvValue("AUROTRONE_GATEWAY_URL");
    deleteTestEnvValue("AUROTRONE_GATEWAY_TOKEN");
    deleteTestEnvValue("AUROTRONE_GATEWAY_PASSWORD");
  });

  afterEach(() => {
    envSnapshot.restore();
  });

  it("defers capture before update, Doctor, and proxy dispatch with debug capture enabled", async () => {
    const stateDir = tempDirs.make("cli-deferred-capture-");
    vi.stubEnv("AUROTRONE_STATE_DIR", stateDir);
    vi.stubEnv("AUROTRONE_CONFIG_PATH", path.join(stateDir, "aurotrone.json"));
    vi.stubEnv("AUROTRONE_DEBUG_PROXY_ENABLED", "1");
    vi.stubEnv("AUROTRONE_DEBUG_PROXY_REQUIRE", "1");
    vi.stubEnv("AUROTRONE_DEBUG_PROXY_SESSION_ID", "cli-original-state");
    vi.stubEnv("AUROTRONE_DEBUG_PROXY_URL", undefined);
    vi.stubGlobal("fetch", globalThis.fetch);
    const database = resolveAurotroneStateSqlitePath();
    const originalArgv = process.argv;
    const originalExitCode = process.exitCode;
    const originalListeners = process.listeners("uncaughtException");
    try {
      for (const args of [
        ["update"],
        ["proxy", "start"],
        ["proxy", "run", "--", "synthetic-child"],
        ["--update"],
        ["doctor", "--fix", "--non-interactive"],
        ["update", "status"],
        ["update", "--dry-run"],
        ["update", "--help"],
        ["doctor", "--help"],
      ]) {
        if (!args.includes("--help")) {
          startup.route.mockImplementationOnce(async () => {
            expect(existsSync(database), `before dispatch: ${args.join(" ")}`).toBe(false);
            return true;
          });
        }
        const argv = ["node", "aurotrone", ...args];
        process.argv = argv;
        await runCliWithExitFinalization({
          run: () => runCli(argv),
          onError: (error) => {
            throw error;
          },
        });
        expect(existsSync(database), `after invocation: ${args.join(" ")}`).toBe(false);
      }
      await initializeDebugProxyCaptureAsync("cli-enabled-control");
      expect(existsSync(database)).toBe(true);
    } finally {
      try {
        await finalizeDebugProxyCaptureAsync();
      } finally {
        try {
          await closeAurotroneStateDatabaseAsync();
        } finally {
          process.argv = originalArgv;
          process.exitCode = originalExitCode;
          for (const listener of process.listeners("uncaughtException")) {
            if (!originalListeners.includes(listener)) {
              process.off("uncaughtException", listener);
            }
          }
          vi.unstubAllGlobals();
          vi.unstubAllEnvs();
        }
      }
    }
  });

  it("carries the single early update preflight through Commander into Doctor", async () => {
    setTestEnvValue("AUROTRONE_UPDATE_IN_PROGRESS", "1");
    startup.route.mockResolvedValueOnce(false);
    const argv = ["node", "aurotrone", "doctor", "--fix", "--non-interactive"];
    const originalArgv = process.argv;
    const originalListeners = process.listeners("uncaughtException");
    process.argv = argv;
    try {
      await expect(runCli(argv)).rejects.toEqual(new ExitError(0));
    } finally {
      process.argv = originalArgv;
      for (const listener of process.listeners("uncaughtException")) {
        if (!originalListeners.includes(listener)) {
          process.off("uncaughtException", listener);
        }
      }
    }

    expect(
      startup.prepareDoctorDatabasePreflight.mock.calls.map(([options]) => options?.scope),
    ).toEqual([undefined]);
    expect(startup.prepareDoctorDatabasePreflight).toHaveBeenCalledBefore(startup.startProxy);
    expect(startup.runDoctorHealthFlow).toHaveBeenCalledExactlyOnceWith(
      expect.any(Object),
      expect.objectContaining({ repair: true, nonInteractive: true }),
      undefined,
      startup.schemas,
    );
  });

  it.each([
    ["--channel", "--", "cleanup"],
    ["cleanup", "--version"],
  ])("keeps cleanup passive before dispatch: %j", async (...args) => {
    const argv = ["node", "aurotrone", "update", ...args];
    await runCli(argv);

    expect(startup.route).toHaveBeenCalledWith(argv);
    expect({
      configReads: startup.readConfig.mock.calls.length,
      proxyStarts: startup.startProxy.mock.calls.length,
      pathEnsures: startup.ensurePath.mock.calls.length,
      dispatcherEnsures: startup.ensureDispatcher.mock.calls.length,
    }).toEqual({ configReads: 0, proxyStarts: 0, pathEnsures: 0, dispatcherEnsures: 0 });
  });

  it.each(["--channel"])("retains update startup when cleanup is the value of %s", async (flag) => {
    await runCli(["node", "aurotrone", "update", flag, "cleanup"]);
    expect(startup.readConfig).toHaveBeenCalledOnce();
    expect(startup.startProxy).toHaveBeenCalledWith({ selected: "synthetic" });
    expect(startup.ensurePath).toHaveBeenCalledOnce();
    expect(startup.ensureDispatcher).toHaveBeenCalledOnce();
  });

  it("applies --profile before dotenv loading", async () => {
    const stateDir = tempDirs.make("cli-profile-env-");
    const workDir = tempDirs.make("cli-profile-work-");
    using _ = vi.spyOn(process, "cwd").mockReturnValue(workDir);
    setTestEnvValue("AUROTRONE_STATE_DIR", stateDir);
    writeFileSync(path.join(stateDir, ".env"), "");
    await runCli(["node", "aurotrone", "--profile", "rawdog", "status"]);

    expect(startup.loadDotEnv).toHaveBeenCalledOnce();
    expect(startup.loadDotEnv).toHaveBeenCalledBefore(startup.prepareDatabase);
    expect(startup.loadDotEnv).toHaveReturnedWith("rawdog");
    expect(process.env.AUROTRONE_PROFILE).toBe("rawdog");
  });

  it("leaves a profile-prefixed pairing code to the container's own CLI", async () => {
    setTestEnvValue("AUROTRONE_CLI_CONTAINER_BYPASS", "1");
    await runCli(["node", "aurotrone", "--container", "demo", "pair", "work:ABCD-EFGH"]);
    expect(process.env.AUROTRONE_PROFILE).toBeUndefined();
  });

  it("rejects --container combined with interleaved --dev", async () => {
    await expect(
      runCli(["node", "aurotrone", "status", "--container", "demo", "--dev"]),
    ).rejects.toThrow("--container cannot be combined with --profile/--dev");
  });
});
