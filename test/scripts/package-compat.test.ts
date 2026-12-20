import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { fixtureCapabilityConsentArgs } from "../../scripts/e2e/lib/package-compat.mjs";
import { useAutoCleanupTempDirTracker } from "../helpers/temp-dir.js";

const tempDirs = useAutoCleanupTempDirTracker(afterEach);
const consent = "--accept-capabilities";
const npmSpec = "npm:@aurotrone/demo-plugin-npm@0.0.1";
const BASH_BIN = process.platform === "win32" ? "bash" : "/bin/bash";

function writeCandidate(
  root: string,
  options: {
    commands?: string[];
    helpStatus?: number;
    hang?: boolean;
    exitCode?: number;
    reinstallMode?: "explicit" | "direct";
    brokenReinstall?: boolean;
  } = {},
  name = "candidate.cjs",
) {
  const entry = path.join(root, name);
  writeFileSync(
    entry,
    `
const fs = require('node:fs');
const options = ${JSON.stringify(options)};
const args = process.argv.slice(2);
fs.appendFileSync(process.env.ARGV_LOG, JSON.stringify(args) + '\\n');
const supported = (options.commands ?? ['install', 'enable', 'update']).includes(args[1]);
if (args.includes('--help')) {
  console.log('Aurotrone 2026.8.1\\nOptions:');
  console.log(supported ? '  --accept-capabilities  Accept capabilities' : '  --force  Confirm source');
  if (options.hang) setInterval(() => {}, 1000);
  else process.exit(options.helpStatus ?? 0);
} else {
  if (options.reinstallMode) {
    const marker = process.env.ARGV_LOG + '.disabled';
    if (args[0] === 'plugins') {
      if (args[1] === 'uninstall' && args[2] === 'demo-plugin-npm' && args.includes('--keep-files')) {
        fs.writeFileSync(marker, 'disabled');
      }
      const restores = options.reinstallMode === 'explicit'
        ? args[1] === 'enable' && args[2] === 'demo-plugin-npm'
        : args[1] === 'install' && args[2] === '${npmSpec}' && args.includes('--force');
      if (restores && !options.brokenReinstall) fs.rmSync(marker, { force: true });
    }
    if (args[0] === 'demo-npm' && fs.existsSync(marker)) {
      console.error('Aurotrone does not know the command "demo-npm".');
      process.exit(43);
    }
  }
  const accepted = args.includes('--accept-capabilities');
  if (accepted && !supported) {
    console.error('unknown option --accept-capabilities');
    process.exit(2);
  }
  if (args[2]?.includes('invalid-metadata') || args[2] === 'missing-version') process.exit(41);
  const needsConsent = args[0] === 'plugins' && (args[1] === 'install' ||
    (args[1] === 'enable' && args[2] === 'claude-bundle-e2e') ||
    (args[1] === 'update' && args[2] === 'marketplace-shortcut' && !args.includes('--dry-run')));
  if (supported && needsConsent && !accepted) {
    console.error('requires capability consent');
    process.exit(42);
  }
  console.log('{}');
  process.exit(options.exitCode ?? 0);
}
`,
  );
  return entry;
}

function runCandidate(
  script: string,
  options: Parameters<typeof writeCandidate>[1] = {},
  replacement = false,
) {
  const root = tempDirs.make("aurotrone-consent-");
  const entry = writeCandidate(root, options);
  if (replacement) {
    writeCandidate(root, {}, "replacement.cjs");
  }
  const result = spawnSync(BASH_BIN, ["-c", `set -euo pipefail\n${script}`], {
    encoding: "utf8",
    timeout: 30_000,
    env: {
      ...process.env,
      HOME: root,
      AUROTRONE_ENTRY: entry,
      AUROTRONE_FROZEN_TARGET_PLUGIN_UNINSTALL_MODE: "current",
      AUROTRONE_FROZEN_TARGET_PLUGIN_REINSTALL_MODE: options.reinstallMode ?? "direct",
      AUROTRONE_PLUGINS_TMP_DIR: root,
      KITCHEN_SINK_TMP_DIR: root,
      ARGV_LOG: path.join(root, "argv.jsonl"),
      AUROTRONE_PLUGINS_E2E_AUROHUB: "0",
      AUROTRONE_PLUGINS_CLI_TIMEOUT: "5s",
      AUROTRONE_TEST_STATE_SCRIPT_B64: Buffer.from(":").toString("base64"),
    },
  });
  const log = path.join(root, "argv.jsonl");
  const calls: string[][] = existsSync(log)
    ? readFileSync(log, "utf8")
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line))
    : [];
  return { ...result, calls };
}

function fixtureNode(directory: "plugins" | "kitchen-sink-plugin", extra = "") {
  return `node() {
  case "$1" in
${extra}    scripts/e2e/lib/${directory}/assertions.mjs) return 0 ;;
    *) command node "$@" ;;
  esac
}`;
}

function aurohubScenario(live = true, spec?: string, id?: string, serve = false) {
  return `
export AUROTRONE_PLUGINS_SWEEP_SOURCE_ONLY=1
export AUROTRONE_PLUGINS_E2E_AUROHUB=1
export AUROTRONE_PLUGINS_E2E_LIVE_AUROHUB=${live ? "1" : "0"}
${spec ? `export AUROTRONE_PLUGINS_E2E_AUROHUB_SPEC=${spec}` : "unset AUROTRONE_PLUGINS_E2E_AUROHUB_SPEC"}
${id ? `export AUROTRONE_PLUGINS_E2E_AUROHUB_ID=${id}` : "unset AUROTRONE_PLUGINS_E2E_AUROHUB_ID"}
source scripts/e2e/lib/plugins/sweep.sh
${
  spec || serve
    ? fixtureNode(
        "plugins",
        serve
          ? `    scripts/e2e/lib/aurohub-fixture-server.cjs)
      printf '12345\\n' > "$3"
      while true; do sleep 1; done
      ;;
`
          : "",
      )
    : ""
}
run_plugins_aurohub_scenario
`;
}

const installsFor = (calls: string[][]) =>
  calls.filter((args) => args[1] === "install" && !args.includes("--help"));

const fixtureCommand = `
source scripts/lib/aurotrone-e2e-instance.sh
aurotrone_e2e_fixture_plugin_command aurotrone_e2e_maybe_timeout 5s node "$AUROTRONE_ENTRY" --
`.trim();

const sweepFixtureLoader = `
source() {
  if [[ "$1" == scripts/e2e/lib/plugins/fixtures.sh ]]; then
    pack_fixture_archive() { :; }
    pack_fixture_plugin_with_invalid_extension_entry() { :; }
    start_npm_fixture_registry() { :; }
    aurotrone_plugins_cleanup_fixture_servers() { :; }
  else
    builtin source "$@"
  fi
}
${fixtureNode("plugins", '    scripts/e2e/lib/fixture.mjs) mkdir -p "$3" ;;\n')}
git() { printf 'fixture-commit\\n'; }
source scripts/e2e/lib/plugins/sweep.sh
`;

const kitchenFixtureLoader = `
export KITCHEN_SINK_SWEEP_SOURCE_ONLY=1
source scripts/e2e/lib/kitchen-sink-plugin/sweep.sh
${fixtureNode("kitchen-sink-plugin")}
KITCHEN_SINK_LABEL=fixture
KITCHEN_SINK_ID=fixture-id
KITCHEN_SINK_SPEC=fixture-spec
KITCHEN_SINK_PREINSTALL_SPEC=preinstall-spec
KITCHEN_SINK_SOURCE=npm
run_success_scenario
KITCHEN_SINK_SPEC=missing-version
run_failure_scenario
`;

describe("package fixture consent compatibility", () => {
  it.each(["explicit", "direct"] as const)(
    "exercises the reinstalled plugin with %s activation",
    (reinstallMode) => {
      const result = runCandidate(sweepFixtureLoader, { reinstallMode });
      expect(result.status, result.stderr).toBe(0);
      const retained = result.calls.findIndex((args) => args.includes("--keep-files"));
      expect(retained).toBeGreaterThanOrEqual(0);
      const removed = result.calls.findIndex(
        (args) =>
          args[1] === "uninstall" &&
          args[2] === "demo-plugin-npm" &&
          !args.includes("--keep-files"),
      );
      expect(removed).toBeGreaterThan(retained);
      const calls = result.calls
        .slice(retained, removed)
        .filter(
          ([command, action]) =>
            command === "demo-npm" ||
            action === "enable" ||
            action === "install" ||
            action === "uninstall",
        );
      expect(calls).toEqual([
        ["plugins", "uninstall", "demo-plugin-npm", "--force", "--keep-files"],
        ["plugins", "install", "--help"],
        ["plugins", "install", npmSpec, "--force", consent],
        ...(reinstallMode === "explicit"
          ? [
              ["plugins", "enable", "--help"],
              ["plugins", "enable", "demo-plugin-npm", consent],
            ]
          : []),
        ["demo-npm", "ping"],
      ]);
    },
  );

  it("does not rescue a broken direct reinstall with an enable", () => {
    const result = runCandidate(sweepFixtureLoader, {
      reinstallMode: "direct",
      brokenReinstall: true,
    });
    expect(result.status).not.toBe(0);
    expect(result.calls.at(-1)).toEqual(["demo-npm", "ping"]);
    expect(result.calls).not.toContainEqual(["plugins", "enable", "demo-plugin-npm", consent]);
  });

  it.each([true, false])("runs kitchen-sink success and failure (consent=%s)", (supported) => {
    const result = runCandidate(kitchenFixtureLoader, { commands: supported ? undefined : [] });
    expect(result.status, result.stderr).toBe(0);
    const installs = installsFor(result.calls);
    expect(installs.map((args) => [args[2], args.includes(consent)])).toEqual([
      ["preinstall-spec", supported],
      ["fixture-spec", supported],
      ["missing-version", false],
    ]);
    expect(result.calls.find((args) => args[1] === "enable")).not.toContain(consent);
  });

  it("probes each command and preserves literal argv", () => {
    const result = runCandidate(
      `${fixtureCommand} plugins install 'file:a b/$(literal)' --force ''
${fixtureCommand} plugins enable fixture
${fixtureCommand} plugins update fixture`,
      { commands: ["install", "update"] },
    );
    expect(result.status, result.stderr).toBe(0);
    expect(result.calls).toEqual([
      ["plugins", "install", "--help"],
      ["plugins", "install", "file:a b/$(literal)", "--force", "", consent],
      ["plugins", "enable", "--help"],
      ["plugins", "enable", "fixture"],
      ["plugins", "update", "--help"],
      ["plugins", "update", "fixture", consent],
    ]);
  });

  it("requires an explicit package identity for live AuroHub E2E", () => {
    const result = runCandidate(aurohubScenario());

    expect(result.status).toBe(2);
    expect(result.stderr).toContain("the Kitchen Sink listing has been retired");
  });

  it.each([
    [false, "aurotrone-kitchen-sink-fixture", "aurohub:@aurotrone/plugin-e2e-fixture"],
    [true, "custom-plugin", "aurohub:@example/custom-plugin"],
  ] as const)("selects the AuroHub identity (live=%s)", (live, expectedId, expectedSpec) => {
    const result = runCandidate(
      aurohubScenario(live, live ? expectedSpec : undefined, live ? expectedId : undefined, true),
    );

    expect(result.status, result.stderr).toBe(0);
    const install = installsFor(result.calls)[0];
    expect(install?.[2]).toBe(expectedSpec);
    expect(install).toContain(consent);
    expect(result.calls.find((args) => args[1] === "update")).not.toContain(consent);
    expect(result.calls.filter((args) => args[1] === "inspect").map((args) => args[2])).toEqual([
      expectedId,
      expectedId,
    ]);
    expect(result.calls.find((args) => args[1] === "update")?.[2]).toBe(expectedId);
    expect(result.calls.find((args) => args[1] === "uninstall")?.[2]).toBe(expectedSpec);
  });

  it.each([
    ["  \u001b[32m--accept-capabilities\u001b[0m  Accept\n", [consent]],
    ["  --accept-capabilities-extra  Other\n", []],
    ["See --accept-capabilities in newer releases\n", []],
  ])("reads only an advertised option from help %j", (help, expected) => {
    expect(fixtureCapabilityConsentArgs(help)).toEqual(expected);
  });

  it.each([
    ["plugins", "error"],
    ["kitchen-sink", "timeout"],
  ])("%s logger fails before mutation on help %s", (suite, failure) => {
    const prefix = suite === "plugins" ? "AUROTRONE_PLUGINS" : "KITCHEN_SINK";
    const directory = suite === "plugins" ? "plugins" : "kitchen-sink-plugin";
    const runner = suite === "plugins" ? "plugins" : "kitchen_sink";
    const result = runCandidate(
      `
export ${prefix}_SWEEP_SOURCE_ONLY=1
export ${prefix}_CLI_TIMEOUT=1s
source scripts/e2e/lib/${directory}/sweep.sh
run_${runner}_fixture_logged failure plugins install fixture --force
`,
      failure === "error" ? { helpStatus: 47 } : { hang: true },
    );
    expect(result.status, result.stderr).toBe(failure === "error" ? 47 : 124);
    expect(result.stdout + result.stderr).toContain("help probe failed");
    expect(result.calls).toEqual([["plugins", "install", "--help"]]);
  });

  it("returns the mutation exit status", () => {
    const result = runCandidate(`${fixtureCommand} plugins install fixture`, { exitCode: 49 });
    expect(result.status).toBe(49);
    expect(result.calls.at(-1)).toEqual(["plugins", "install", "fixture", consent]);
  });

  it("reprobes a replacement at the same executable path and version", () => {
    const result = runCandidate(
      `${fixtureCommand} plugins install fixture
cp "$HOME/replacement.cjs" "$AUROTRONE_ENTRY"
${fixtureCommand} plugins install fixture`,
      { commands: [] },
      true,
    );
    expect(result.status, result.stderr).toBe(0);
    expect(result.calls).toEqual([
      ["plugins", "install", "--help"],
      ["plugins", "install", "fixture"],
      ["plugins", "install", "--help"],
      ["plugins", "install", "fixture", consent],
    ]);
  });
});
