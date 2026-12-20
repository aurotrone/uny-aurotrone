import { join, resolve } from "node:path";
import type { DaemonRuntimePinSnapshot } from "../../daemon/runtime-pin-types.js";
const pinSnapshotMock = vi.hoisted(() =>
  vi.fn<() => DaemonRuntimePinSnapshot>(() => ({ revision: "empty", stored: false })),
);
const pinMigrationMock = vi.hoisted(() => vi.fn(async () => {}));
// mock-isolation: Planning tests replace pin storage and migration to avoid touching disk state.
vi.mock("../../daemon/runtime-pin-state.js", () => ({
  withDaemonRuntimePinMigration: async <T>(_env: NodeJS.ProcessEnv, run: () => T) => {
    await pinMigrationMock();
    return run();
  },
  readDaemonRuntimePin: pinSnapshotMock,
}));
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { GatewayService, GatewayServiceState } from "../../daemon/service.js";
import { requireMockCallArg } from "./lifecycle.test-helpers.js";

const buildGatewayInstallPlanMock = vi.hoisted(() =>
  vi.fn(async () => ({
    programArguments: ["/usr/bin/aurotrone", "gateway", "run"],
    workingDirectory: "/tmp/aurotrone",
    environment: { TELEGRAM_DEFAULT_BOTTOKEN: "planned-file-token" },
    environmentValueSources: { TELEGRAM_DEFAULT_BOTTOKEN: "file" },
  })),
);
const resolveGatewayInstallTokenMock = vi.hoisted(() => vi.fn());
const readConfigFileSnapshotForWriteMock = vi.hoisted(() => vi.fn());
const readBestEffortConfigMock = vi.hoisted(() => vi.fn());
const resolveAurotroneWrapperPathMock = vi.hoisted(() => vi.fn());
const formatGatewayServiceStartRepairIssuesMock = vi.hoisted(() => vi.fn());
const defaultRuntimeLogMock = vi.hoisted(() => vi.fn());
const assertGatewayServiceMutationAllowedMock = vi.hoisted(() => vi.fn());
const resolveBunRuntimeInfoMock = vi.hoisted(() => vi.fn());

vi.mock("../../commands/daemon-install-helpers.js", () => ({
  buildGatewayInstallPlan: buildGatewayInstallPlanMock,
}));

vi.mock("../../commands/gateway-install-token.js", () => ({
  resolveGatewayInstallToken: resolveGatewayInstallTokenMock,
}));

// mock-isolation: config handoff must stay in-memory and reject reads after synthetic activation.
vi.mock("../../config/io.js", () => ({
  readConfigFileSnapshotForWrite: readConfigFileSnapshotForWriteMock,
  createConfigIO: () => ({ readBestEffortConfig: readBestEffortConfigMock }),
}));

vi.mock("../../daemon/program-args.js", () => ({
  AUROTRONE_WRAPPER_ENV_KEY: "AUROTRONE_WRAPPER",
  resolveAurotroneWrapperPath: resolveAurotroneWrapperPathMock,
}));

vi.mock("../../daemon/runtime-paths.js", () => ({
  resolveBunRuntimeInfo: resolveBunRuntimeInfoMock,
  resolvePinnedDaemonRuntimePath: vi.fn(async (path) => path),
}));

vi.mock("../../daemon/service.js", () => ({
  formatGatewayServiceStartRepairIssues: formatGatewayServiceStartRepairIssuesMock,
}));

vi.mock("../../infra/gateway-supervision.js", () => ({
  assertGatewayServiceMutationAllowed: assertGatewayServiceMutationAllowedMock,
}));

vi.mock("../../runtime.js", () => ({
  defaultRuntime: { log: defaultRuntimeLogMock },
}));

const { repairLoadedGatewayServiceForStart } = await import("./start-repair.js");

const homeEnv = { HOME: "/home/aurotrone" };
type ServiceCommand = NonNullable<GatewayServiceState["command"]>;

function repairFixture(command: Partial<ServiceCommand> = {}, loaded = true) {
  const service = {
    install: vi.fn<GatewayService["install"]>(async () => {}),
    isLoaded: vi.fn(async () => loaded),
  };
  const state: GatewayServiceState = {
    installed: true,
    loadState: { status: "loaded" },
    running: false,
    env: {},
    command: {
      programArguments: ["fixture/bin/aurotrone", "gateway", "run"],
      environment: homeEnv,
      ...command,
    },
  };
  const params = {
    service,
    state,
    issues: [{ message: "old port" }],
    json: true,
    stdout: process.stdout,
  };
  return { service, state, params };
}

function expectNoPlanning(service: ReturnType<typeof repairFixture>["service"]) {
  expect(resolveGatewayInstallTokenMock).not.toHaveBeenCalled();
  expect(buildGatewayInstallPlanMock).not.toHaveBeenCalled();
  expect(service.install).not.toHaveBeenCalled();
}

function installPlan() {
  return requireMockCallArg(buildGatewayInstallPlanMock, "install plan");
}

describe("repairLoadedGatewayServiceForStart", () => {
  beforeEach(() => {
    pinSnapshotMock.mockReset().mockReturnValue({ revision: "empty", stored: false });
    pinMigrationMock.mockReset().mockResolvedValue(undefined);
    vi.stubEnv("HOME", homeEnv.HOME);
    vi.stubEnv("AUROTRONE_CONFIG_PATH", "");
    vi.stubEnv("AUROTRONE_GATEWAY_PORT", "");
    vi.stubEnv("AUROTRONE_HOME", "");
    vi.stubEnv("AUROTRONE_PROFILE", "");
    vi.stubEnv("AUROTRONE_STATE_DIR", "");
    vi.clearAllMocks();
    resolveGatewayInstallTokenMock.mockReset().mockResolvedValue({ warnings: [] });
    readConfigFileSnapshotForWriteMock.mockReset().mockResolvedValue({
      snapshot: { exists: true, valid: true, sourceConfig: {}, config: {} },
      writeOptions: { expectedConfigPath: "/tmp/aurotrone.json" },
    });
    readBestEffortConfigMock.mockReset().mockResolvedValue({});
    resolveAurotroneWrapperPathMock.mockReset().mockResolvedValue("/usr/bin/aurotrone");
    formatGatewayServiceStartRepairIssuesMock.mockReset().mockReturnValue("stale service port");
    assertGatewayServiceMutationAllowedMock.mockReset();
    resolveBunRuntimeInfoMock.mockReset().mockResolvedValue({ status: "supported" });
  });
  afterEach(() => vi.unstubAllEnvs());

  it.each(["start", "restart"] as const)(
    "publishes planned command and newly generated auth before %s activation",
    async (action) => {
      const { service, params } = repairFixture();
      let custodyHeld = true;
      const beforeServiceMutation = async () => {
        custodyHeld = false;
      };
      const config = { gateway: { auth: { token: "fresh-repair-token" } } };
      resolveGatewayInstallTokenMock.mockImplementation(async () => {
        readBestEffortConfigMock.mockResolvedValue(config);
        return { warnings: [] };
      });
      service.install.mockImplementation(async (args) => {
        readBestEffortConfigMock.mockRejectedValue(new Error("Config custody was handed off."));
        readConfigFileSnapshotForWriteMock.mockRejectedValue(
          new Error("Source config custody was handed off."),
        );
        await args.beforeMutation?.();
        expect(custodyHeld).toBe(false);
      });

      const result =
        action === "restart"
          ? await repairLoadedGatewayServiceForStart({ ...params, action, beforeServiceMutation })
          : await repairLoadedGatewayServiceForStart({ ...params, beforeServiceMutation });

      expect(result.lifecycle.config).toBe(config);
      expect(result.lifecycle).toMatchObject({
        command: {
          programArguments: ["/usr/bin/aurotrone", "gateway", "run"],
          workingDirectory: "/tmp/aurotrone",
          environment: { TELEGRAM_DEFAULT_BOTTOKEN: "planned-file-token" },
        },
        env: { HOME: "/home/aurotrone" },
      });
    },
  );

  it("leaves the service untouched when runtime-pin migration is pending", async () => {
    const failure = new Error("Runtime pin migration pending; run aurotrone doctor.");
    pinMigrationMock.mockRejectedValueOnce(failure);
    const { service, params } = repairFixture({
      programArguments: ["fixture/bin/node", "/fixture/aurotrone.mjs", "gateway"],
    });
    await expect(repairLoadedGatewayServiceForStart(params)).rejects.toBe(failure);
    expect(pinSnapshotMock).not.toHaveBeenCalled();
    expectNoPlanning(service);
  });

  it.each([
    {
      kind: "sealed",
      reason: "foreign-owner",
      artifact: "service-file",
      guidance: "deployment owner",
    },
    {
      kind: "unknown",
      reason: "unsafe-permissions",
      artifact: "service-directory",
      guidance: "chmod go-w",
    },
  ] as const)(
    "explains $reason without exposing raw details or doing config/token work",
    async ({ guidance, ...capability }) => {
      const { service, state, params } = repairFixture({
        programArguments: ["fixture/bin/aurotrone", "gateway"],
      });
      state.env = homeEnv;
      const guarded = {
        ...service,
        readDefinitionMutationCapability: vi.fn(async () => ({
          ...capability,
          detail: "repair-inspection-secret-canary",
        })),
      };
      for (const action of ["start", "restart"] as const) {
        const repair =
          action === "restart"
            ? repairLoadedGatewayServiceForStart({ ...params, service: guarded, action })
            : repairLoadedGatewayServiceForStart({ ...params, service: guarded });
        await expect(repair).rejects.toThrow(`SERVICE_DEFINITION_${capability.kind.toUpperCase()}`);
        await expect(repair).rejects.toThrow(guidance);
        await expect(repair).rejects.not.toThrow("secret-canary");
      }
      expect(readConfigFileSnapshotForWriteMock).not.toHaveBeenCalled();
      expectNoPlanning(service);
    },
  );

  it("preserves the managed base environment when an environment-only drop-in overrides it", async () => {
    pinSnapshotMock.mockReturnValue({
      revision: "prior",
      stored: true,
      pin: { runtime: "bun", path: "/inactive/bun" },
    });
    const existingEnvironment = {
      ...homeEnv,
      AUROTRONE_WRAPPER: "/usr/bin/aurotrone",
      TELEGRAM_DEFAULT_BOTTOKEN: "existing-env-file-token",
    };
    const existingEnvironmentValueSources = { TELEGRAM_DEFAULT_BOTTOKEN: "file" as const };
    const programArguments = ["fixture/bin/node", "/usr/local/bin/aurotrone", "gateway"];
    const { service, state, params } = repairFixture({
      programArguments,
      environment: {
        ...existingEnvironment,
        AUROTRONE_WRAPPER: "/srv/operator/aurotrone",
        OPERATOR_DROPIN_ONLY: "operator-owned",
        NODE_OPTIONS: "--max-old-space-size=512",
        TELEGRAM_DEFAULT_BOTTOKEN: "operator-drop-in-token",
      },
      environmentValueSources: { TELEGRAM_DEFAULT_BOTTOKEN: "inline" },
      managedDefinition: {
        programArguments,
        environment: existingEnvironment,
        environmentValueSources: existingEnvironmentValueSources,
      },
      managedOverrides: {
        environment: { keys: ["NODE_OPTIONS", "TELEGRAM_DEFAULT_BOTTOKEN"] },
      },
    });
    const result = await repairLoadedGatewayServiceForStart(params);
    expect(result.lifecycle.command?.environment).toMatchObject({
      NODE_OPTIONS: "--max-old-space-size=512",
      TELEGRAM_DEFAULT_BOTTOKEN: "operator-drop-in-token",
    });
    expect(result.lifecycle.env.TELEGRAM_DEFAULT_BOTTOKEN).toBe("operator-drop-in-token");
    const plan = installPlan();
    expect(plan.existingCommand).toBe(state.command);
    expect(plan.existingEnvironment).toBe(existingEnvironment);
    expect(plan.existingEnvironmentValueSources).toBe(existingEnvironmentValueSources);
    expect(plan).toMatchObject({
      existingEnvironment: { TELEGRAM_DEFAULT_BOTTOKEN: "existing-env-file-token" },
      existingEnvironmentValueSources: { TELEGRAM_DEFAULT_BOTTOKEN: "file" },
    });
    expect(plan.env).not.toHaveProperty("OPERATOR_DROPIN_ONLY");
    expect(plan.pinnedRuntimePath).toBe("/inactive/bun");
    expect(resolveAurotroneWrapperPathMock).toHaveBeenCalledWith("/usr/bin/aurotrone");
    expect(resolveBunRuntimeInfoMock).not.toHaveBeenCalled();
    expect(service.install).toHaveBeenCalledWith(
      expect.objectContaining({
        environment: { TELEGRAM_DEFAULT_BOTTOKEN: "planned-file-token" },
        environmentValueSources: { TELEGRAM_DEFAULT_BOTTOKEN: "file" },
      }),
    );
  });

  it.each([
    { status: "supported", expectedRuntime: "bun" },
    { status: "probe-failed", expectedRuntime: null },
    { status: "unsupported", sqliteSelectionError: true, expectedRuntime: null },
  ])(
    "repairs installed Bun only with a known probe result ($status, selection error: $sqliteSelectionError)",
    async ({ status, sqliteSelectionError, expectedRuntime }) => {
      const error = new Error("Bun runtime probe failed: EACCES");
      const selectionError = "Invalid AUROTRONE_SQLITE_LIBRARY";
      resolveBunRuntimeInfoMock.mockResolvedValue({
        status,
        error,
        ...(sqliteSelectionError ? { sqliteSelectionError: selectionError } : {}),
      });
      const { service, params } = repairFixture({
        programArguments: ["fixture/bin/bun", "aurotrone", "gateway", "--port", "18789"],
        environment: { ...homeEnv, AUROTRONE_GATEWAY_PORT: "18789" },
      });
      const repair = repairLoadedGatewayServiceForStart(params);
      if (expectedRuntime === null) {
        await expect(repair).rejects.toThrow(
          status === "probe-failed" ? error.message : selectionError,
        );
        expectNoPlanning(service);
      } else {
        await repair;
        expect(installPlan()).toMatchObject({
          runtime: "bun",
          runtimePath: "fixture/bin/bun",
        });
      }
    },
  );

  describe.each(["linux", "win32"] as const)("operator overrides on %s", (platform) => {
    it.each([
      ["command", { launcher: "command" as const }, homeEnv],
      [
        "gateway target environment",
        { environment: { keys: ["AUROTRONE_STATE_DIR"] } },
        { ...homeEnv, AUROTRONE_STATE_DIR: "/srv/operator-state" },
      ],
    ])(
      "refuses an ineffective stopped-service repair for a %s override",
      async (_, overrides, environment) => {
        const originalPlatform = process.platform;
        Object.defineProperty(process, "platform", { value: platform });
        try {
          const managedDefinition = {
            programArguments: ["fixture/bin/aurotrone", "gateway", "run"],
            workingDirectory: "/srv/aurotrone",
            environment: homeEnv,
          };
          const { service, params } = repairFixture({
            ...managedDefinition,
            environment,
            sourcePath: "/home/aurotrone/.config/systemd/user/aurotrone-work.service",
            managedDefinition,
            managedOverrides: overrides,
          });
          await expect(repairLoadedGatewayServiceForStart(params)).rejects.toThrow(
            platform === "win32"
              ? /Scheduled Task.*registered action and working directory/
              : /systemd drop-in.*systemctl --user cat aurotrone-work\.service/,
          );
          expect(readConfigFileSnapshotForWriteMock).not.toHaveBeenCalled();
          expectNoPlanning(service);
        } finally {
          Object.defineProperty(process, "platform", { value: originalPlatform });
        }
      },
    );
  });

  it("refuses start repair when ambient state, config, and port target a different service", async () => {
    const installed = resolve(homeEnv.HOME, ".aurotrone");
    const ambient = resolve(homeEnv.HOME, "stress-state");
    const configPath = join(ambient, "aurotrone.json");
    vi.stubEnv("AUROTRONE_STATE_DIR", ambient);
    vi.stubEnv("AUROTRONE_CONFIG_PATH", configPath);
    const config = { gateway: { port: 18_999 } };
    readConfigFileSnapshotForWriteMock.mockResolvedValue({
      snapshot: { exists: true, valid: true, sourceConfig: config, config },
      writeOptions: { expectedConfigPath: configPath },
    });
    const { service, params } = repairFixture({
      programArguments: ["fixture/bin/aurotrone", "gateway", "--port", "18789"],
      environment: { ...homeEnv, AUROTRONE_GATEWAY_PORT: "18789" },
    });
    await expect(repairLoadedGatewayServiceForStart(params)).rejects.toThrow(
      [
        "Refusing to repair the managed Gateway service because the current invocation targets a different Gateway:",
        `- AUROTRONE_STATE_DIR: installed=${JSON.stringify(installed)}, ambient=${JSON.stringify(ambient)}`,
        `- AUROTRONE_CONFIG_PATH: installed=${JSON.stringify(join(installed, "aurotrone.json"))}, ambient=${JSON.stringify(configPath)}`,
        '- gateway.port: installed="18789", ambient="18999"',
        "Run `aurotrone gateway start` with the installed state directory, config path, and port (or unset conflicting environment overrides). To retarget intentionally, run `aurotrone gateway install --force`.",
      ].join("\n"),
    );
    expectNoPlanning(service);
  });

  it("refuses repair when a legacy service does not identify its installed state directory", async () => {
    vi.stubEnv("HOME", "/home/ambient-user");
    const { service, params } = repairFixture({
      programArguments: ["fixture/bin/aurotrone", "gateway", "--port", "18789"],
      environment: { AUROTRONE_GATEWAY_PORT: "18789" },
    });
    await expect(repairLoadedGatewayServiceForStart(params)).rejects.toThrow(
      "installed state directory cannot be determined",
    );
    expectNoPlanning(service);
  });

  it("fails restart repair when the post-install probe returns false", async () => {
    const { service, params } = repairFixture({}, false);
    await expect(
      repairLoadedGatewayServiceForStart({ ...params, action: "restart" }),
    ).rejects.toThrow("Gateway service is not loaded after repair.");
    expect(service.install).toHaveBeenCalledTimes(1);
  });
});
