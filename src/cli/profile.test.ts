import path from "node:path";
import { describe, expect, it } from "vitest";
import { formatCliCommand } from "./command-format.js";
import { applyCliProfileEnv, parseCliProfileArgs } from "./profile.js";

function inheritedEnv(profile = "main", overrides: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  const stateDir = `/home/peter/.aurotrone${profile === "default" ? "" : `-${profile}`}`;
  return {
    AUROTRONE_PROFILE: profile,
    AUROTRONE_STATE_DIR: stateDir,
    AUROTRONE_CONFIG_PATH: path.join(stateDir, "aurotrone.json"),
    ...overrides,
  };
}

function selectProfile(env: NodeJS.ProcessEnv, profile = "work") {
  applyCliProfileEnv({ profile, env, homedir: () => "/home/peter" });
}

const selectorKeys = [
  "AUROTRONE_LAUNCHD_LABEL",
  "AUROTRONE_SYSTEMD_UNIT",
  "AUROTRONE_WINDOWS_TASK_NAME",
];
const gatewaySelectors = ["ai.aurotrone.main", "aurotrone-gateway-main", "Aurotrone Gateway (main)"];
const nodeSelectors = ["ai.aurotrone.node", "aurotrone-node.service", "Aurotrone Node"];

function serviceEnv(selectors: string[], kind?: string, port?: string) {
  return inheritedEnv("main", {
    ...Object.fromEntries(selectorKeys.map((key, i) => [key, selectors[i]])),
    ...(kind ? { AUROTRONE_SERVICE_MARKER: "aurotrone", AUROTRONE_SERVICE_KIND: kind } : {}),
    ...(port ? { AUROTRONE_GATEWAY_PORT: port } : {}),
  });
}

describe("parseCliProfileArgs", () => {
  const argv = (args: string) => ["node", "aurotrone", ...args.split(" ")];
  it.each<[string, string | null, string?]>([
    ["--no-color gateway --dev --allow-unconfigured", null],
    ["qa matrix --profile fast --fail-fast", null],
    ["qa run --profile=release --output qa-report.md", "release", "qa run --output qa-report.md"],
  ])(
    "selects the root profile without consuming command-local flags: %j",
    (args, profile, remaining = args) => {
      expect(parseCliProfileArgs(argv(args))).toEqual({
        ok: true,
        profile,
        argv: argv(remaining),
      });
    },
  );

  it.each<[string, string | null]>([
    ["pair work:ABCD-EFGH", "work"],
    ["pair --yes work:abcdefgh", "work"],
    ["--profile work pair work:ABCD-EFGH", "work"],
    ["pair -- work:ABCD-EFGH", "work"],
    ["pair --timeout 5000 work:ABCD-EFGH", "work"],
    ["pair ABCD-EFGH", null],
    ["status work:ABCD-EFGH", null],
    ["--container demo pair work:ABCD-EFGH", null],
  ])("routes a pairing code to the profile it names: %s", (args, profile) => {
    expect(parseCliProfileArgs(argv(args))).toMatchObject({ ok: true, profile });
  });

  it("leaves a pairing code to the container a caller already selected", () => {
    expect(parseCliProfileArgs(argv("pair work:ABCD-EFGH"), "demo")).toMatchObject({
      ok: true,
      profile: null,
    });
  });

  it.each([
    "pair ../x:ABCD-EFGH",
    "pair :ABCD-EFGH",
    "--profile home pair work:ABCD-EFGH",
    "--profile home pair -- work:ABCD-EFGH",
  ])("rejects a pairing code whose profile is invalid or contradicts --profile: %s", (args) => {
    expect(parseCliProfileArgs(argv(args)).ok).toBe(false);
  });

  it.each(["--profile", "--dev --profile work status", "--profile work --dev status"])(
    "rejects invalid profile options: %s",
    (args) => {
      expect(parseCliProfileArgs(argv(args)).ok).toBe(false);
    },
  );
});

describe("applyCliProfileEnv", () => {
  const workStateDir = path.join(path.resolve("/home/peter"), ".aurotrone-work");
  it.each<[string, NodeJS.ProcessEnv, string, NodeJS.ProcessEnv]>([
    [
      "explicit paths",
      { AUROTRONE_PROFILE: "prod", AUROTRONE_STATE_DIR: "/custom", AUROTRONE_GATEWAY_PORT: "19099" },
      "dev",
      {
        AUROTRONE_PROFILE: "dev",
        AUROTRONE_STATE_DIR: "/custom",
        AUROTRONE_GATEWAY_PORT: "19099",
        AUROTRONE_CONFIG_PATH: path.join("/custom", "aurotrone.json"),
      },
    ],
    [
      "unmarked default profile",
      inheritedEnv("default", { AUROTRONE_PROFILE: undefined }),
      "work",
      inheritedEnv("work", {
        AUROTRONE_STATE_DIR: workStateDir,
        AUROTRONE_CONFIG_PATH: path.join(workStateDir, "aurotrone.json"),
      }),
    ],
    ["case-distinct profile", inheritedEnv("Main"), "main", inheritedEnv("main")],
  ])("switches %s without leaking another profile's paths", (_name, env, profile, expected) => {
    selectProfile(env, profile);
    expect(env).toEqual(expected);
  });

  it.each([
    ["gateway", "dev", "19001", undefined],
    ["node", "work", "19999", nodeSelectors],
    [undefined, "work", undefined, undefined],
  ] as const)("isolates profiles from %s service selectors", (kind, profile, port, selectors) => {
    const env = serviceEnv(
      kind === "node" ? nodeSelectors : gatewaySelectors,
      kind,
      kind === "node" ? "19999" : kind === "gateway" ? "18789" : undefined,
    );
    if (kind === "gateway") {
      env.AUROTRONE_SYSTEMD_UNIT += ".service";
    }
    selectProfile(env, profile);
    expect(selectorKeys.map((key) => env[key])).toEqual(
      selectors ?? [undefined, undefined, undefined],
    );
    expect(env.AUROTRONE_GATEWAY_PORT).toBe(port);
    if (kind === "gateway") {
      expect(env).toMatchObject({
        AUROTRONE_PROFILE: "dev",
        AUROTRONE_STATE_DIR: "/home/peter/.aurotrone-dev",
      });
      expect(env.AUROTRONE_CONFIG_PATH).toBeUndefined();
    }
  });
});

describe("formatCliCommand", () => {
  it.each<[string, NodeJS.ProcessEnv, string?]>([
    ["aurotrone doctor --fix", { AUROTRONE_PROFILE: "Default" }],
    ["aurotrone doctor --fix", { AUROTRONE_PROFILE: "bad profile" }],
    ["aurotrone --dev doctor", { AUROTRONE_PROFILE: "dev" }],
    [
      "aurotrone doctor --fix",
      { AUROTRONE_PROFILE: "  jbaurotrone  " },
      "aurotrone --profile jbaurotrone doctor --fix",
    ],
    ["aurotrone gateway status --deep", { AUROTRONE_CONTAINER_HINT: "demo; rm -rf /" }],
    ["npx aurotrone@2026.10.1 gateway status", { AUROTRONE_CONTAINER_HINT: "demo" }],
    ["aurotrone@2026.10.1 doctor --fix", { AUROTRONE_PROFILE: "work" }],
    ["aurotrone-2026.10.1 status", { AUROTRONE_CONTAINER_HINT: "demo" }],
    ["aurotrone-update --help", { AUROTRONE_PROFILE: "work" }],
    ["bunx aurotrone@latest doctor", { AUROTRONE_CONTAINER_HINT: "demo" }],
    ["pnpm aurotrone@latest doctor", { AUROTRONE_PROFILE: "work" }],
    [
      "pnpm aurotrone plugins update telegram",
      { AUROTRONE_CONTAINER_HINT: "demo", AUROTRONE_PROFILE: "work" },
      "pnpm aurotrone --container demo plugins update telegram",
    ],
  ])("formats %s with %j", (cmd, env, expected = cmd) => {
    expect(formatCliCommand(cmd, env)).toBe(expected);
  });
});
