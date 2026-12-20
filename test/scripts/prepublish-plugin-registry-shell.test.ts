import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { afterEach, describe, expect, it, onTestFinished } from "vitest";
import { parse } from "yaml";
import { awaitGateBeforeSettlement, withinTest } from "../helpers/promise.js";
import { useAutoCleanupTempDirTracker } from "../helpers/temp-dir.js";
import { resolveWorkflowBash } from "../helpers/workflow-bash.js";
import {
  SOURCE_SHA,
  VERSION,
  registryFixture as makeRegistryFixture,
  sha256,
  writeTarball,
} from "./prepublish-plugin-registry.fixture.js";

const BASELINE_VERSION = "2026.7.1";
const SCRIPT = "scripts/e2e/lib/prepublish-plugin-registry.sh";
const tempDirs = useAutoCleanupTempDirTracker(afterEach);

function runShell(
  script: string,
  env: NodeJS.ProcessEnv,
  options: { cwd?: string; timeout?: number; mounted?: boolean } = {},
) {
  const { mounted, ...spawnOptions } = options;
  return spawnSync("bash", [...(mounted ? [resolve(SCRIPT), "bash"] : []), "-c", script], {
    encoding: "utf8",
    ...spawnOptions,
    env: { ...process.env, ...env },
  });
}

function createTarball(
  root: string,
  outputDir: string,
  name: string,
  filename: string,
  version = VERSION,
  extra: Record<string, unknown> = {},
) {
  return writeTarball(root, join(outputDir, filename), name, version, extra);
}

function registryFixture(root: string, names: string[], version = VERSION) {
  return makeRegistryFixture(
    root,
    names.toSorted((a, b) => a.localeCompare(b)),
    version,
    {
      candidateMetadata: true,
    },
  );
}

async function withPublishedRegistry(
  root: string,
  signal: AbortSignal,
  run: (url: string) => void | Promise<void>,
  version = BASELINE_VERSION,
) {
  const portFile = join(root, "upstream-port");
  const args = [
    "aurotrone",
    "@aurotrone/ai",
    "@aurotrone/codex",
    "@aurotrone/discord",
    "@aurotrone/whatsapp",
    "fixture-dev-only",
  ].flatMap((name, index) => [
    name,
    version,
    createTarball(root, root, name, `baseline-${index}.tgz`, version, {
      provenance: "published",
      ...(name === "aurotrone" ? { dependencies: { "@aurotrone/ai": version } } : {}),
    }),
  ]);
  const server = spawn(
    process.execPath,
    [resolve("scripts/e2e/lib/plugins/npm-registry-server.mjs"), portFile, ...args],
    {
      stdio: ["ignore", "ignore", "ignore", "ipc"],
      env: {
        ...process.env,
        AUROTRONE_NPM_REGISTRY_PORT: "0",
        AUROTRONE_NPM_REGISTRY_BIND_HOST: "127.0.0.1",
        AUROTRONE_NPM_REGISTRY_UPSTREAM: "",
        AUROTRONE_PREPUBLISH_PLUGIN_REGISTRY_URL: "",
        AUROTRONE_NPM_REGISTRY_MERGE_UPSTREAM: "",
        AUROTRONE_NPM_REGISTRY_DIST_TAGS: "",
      },
    },
  );
  const listening = once(server, "message");
  const closed = once(server, "close");
  const stop = async () => {
    server.kill("SIGTERM");
    await closed;
  };
  onTestFinished(stop);
  try {
    const [port]: unknown[] = await withinTest(
      awaitGateBeforeSettlement(listening, closed, `Child exited before writing ${portFile}`),
      signal,
    );
    if (typeof port !== "number") {
      throw new Error("Missing registry listening port");
    }
    await run(`http://127.0.0.1:${port}`);
  } finally {
    await stop();
  }
}

describe("prepublish plugin registry shell helper", () => {
  it.for([VERSION])(
    "installs a published baseline before candidate %s and reaps its registry on failure",
    async (version, { signal }) => {
      const root = tempDirs.make("aurotrone-prepublish-command-");
      const fixture = registryFixture(root, ["aurotrone", "@aurotrone/ai"], version);
      const registryUrl = join(root, "registry-url");
      await withPublishedRegistry(root, signal, async (upstream) => {
        const result = runShell(
          `
set -euo pipefail
test "$BUN_CONFIG_REGISTRY" = "$NPM_CONFIG_REGISTRY"
npm install --prefix "$INSTALL_DIR" aurotrone@latest --ignore-scripts --no-fund --no-audit --package-lock=false --userconfig=/dev/null --cache "$INSTALL_DIR/cache"
node -e 'const assert=require("node:assert/strict"); for(const name of ["aurotrone", "@aurotrone/ai"]) assert.equal(require(process.env.INSTALL_DIR+"/node_modules/"+name+"/package.json").version, process.env.BASELINE_VERSION);'
npm install --prefix "$INSTALL_DIR" "$ROOT_TARBALL" --ignore-scripts --no-fund --no-audit --package-lock=false --userconfig=/dev/null --cache "$INSTALL_DIR/cache"
node -e 'const fs=require("node:fs"); const root=require(process.env.INSTALL_DIR+"/node_modules/aurotrone/package.json"); const ai=require(process.env.INSTALL_DIR+"/node_modules/@aurotrone/ai/package.json"); if(root.dependencies["@aurotrone/ai"] !== ai.version) process.exit(1); fs.writeFileSync(process.env.REGISTRY_URL_FILE, process.env.NPM_CONFIG_REGISTRY);'
exit 17
`,
          {
            ...fixture.env,
            AUROTRONE_NPM_REGISTRY_UPSTREAM: upstream,
            BASELINE_VERSION,
            INSTALL_DIR: join(root, "install"),
            ROOT_TARBALL: join(fixture.artifactDir, "aurotrone.tgz"),
            REGISTRY_URL_FILE: registryUrl,
          },
          { cwd: root, timeout: 30_000, mounted: true },
        );

        expect(result.status, result.stdout + result.stderr).toBe(17);
        await expect(
          fetch(readFileSync(registryUrl, "utf8"), { signal: AbortSignal.timeout(1_000) }),
        ).rejects.toThrow();
      });
    },
  );

  it.for(["install", "startup"])(
    "keeps published bytes through survivor baseline %s when candidate versions match",
    async (stage, { signal }) => {
      const baselineVersion = "2026.8.1";
      const root = tempDirs.make("aurotrone-survivor-same-version-");
      const fixture = registryFixture(
        root,
        ["aurotrone", "@aurotrone/ai", "@aurotrone/codex", "@aurotrone/discord", "@aurotrone/whatsapp"],
        baselineVersion,
      );
      const source = readFileSync("scripts/e2e/lib/upgrade-survivor/run.sh", "utf8");
      const functions = [
        "normalize_baseline_spec",
        "normalize_baseline",
        "install_baseline",
        "start_gateway",
      ]
        .map((name) => {
          const start = source.indexOf(`${name}() {`);
          const end = source.indexOf("\n}\n", start);
          if (start < 0 || end < start) {
            throw new Error(`Missing survivor owner ${name}`);
          }
          return source.slice(start, end + 3);
        })
        .join("\n");
      const bin = join(root, "bin");
      mkdirSync(bin);
      writeFileSync(
        join(bin, "aurotrone"),
        `#!/usr/bin/env bash
set -euo pipefail
if [ "$1" = --version ]; then
  printf '%s\\n' "$BASELINE_VERSION"
elif [ "$1" = plugins ]; then
  test "$2" = install
  if [ "$3" = --help ]; then
    printf 'Usage: plugins install <spec>\\n'
  else
    test "$4" = --force
    npm install --prefix "$PLUGIN_INSTALL" "$3" --ignore-scripts --no-fund --no-audit --package-lock=false
    node -e 'const assert=require("node:assert/strict"); const spec=process.argv[1]; const name=spec.slice(0,spec.lastIndexOf("@")); const plugin=require(process.env.PLUGIN_INSTALL+"/node_modules/"+name+"/package.json"); assert.equal(plugin.provenance,"published"); assert.equal(plugin.version,process.env.BASELINE_VERSION);' "$3"
    printf '%s\\n' "$3" >>"$COMPANION_INSTALLS"
  fi
else
  test "$1" = gateway
  npm install --prefix "$PLUGIN_INSTALL" "@aurotrone/discord@$BASELINE_VERSION" --ignore-scripts --no-fund --no-audit --package-lock=false
  node -e 'const assert=require("node:assert/strict"); assert.equal(require(process.env.PLUGIN_INSTALL+"/node_modules/@aurotrone/discord/package.json").provenance,"published");'
  touch "$READY"
fi
`,
        { mode: 0o755 },
      );
      await withPublishedRegistry(
        root,
        signal,
        async (upstream) => {
          const result = runShell(
            `
set -euo pipefail
source "$HELPER"
source "$INSTANCE_HELPER"
${functions}
source "$MISSING_LOAD_PATH"
package_root() { printf '%s/lib/node_modules/aurotrone' "$npm_config_prefix"; }
read_installed_version() { node -p 'require(process.env.npm_config_prefix+"/lib/node_modules/aurotrone/package.json").version'; }
aurotrone_e2e_maybe_timeout() { shift; "$@"; }
aurotrone_e2e_print_log() { cat "$1"; }
aurotrone_e2e_read_positive_int_env() { printf 90; }
aurotrone_e2e_wait_gateway_ready() { wait "$1"; }
check_gateway_probes() { test -n "$gateway_pid"; test -f "$READY"; }
stop_gateway() { :; }
phase() { shift; "$@"; }
registry_before="$NPM_CONFIG_REGISTRY"
serving_candidate_identity=""
normalize_baseline
if [ "$STAGE" = install ]; then
  install_baseline
  test "$baseline_version" = "$BASELINE_VERSION"
  node -e 'const assert=require("node:assert/strict"); assert.equal(require(process.env.npm_config_prefix+"/lib/node_modules/aurotrone/node_modules/@aurotrone/ai/package.json").provenance,"published");'
else
  normalize_baseline
  mkdir -p "$ARTIFACT_ROOT/missing-load-path"
  run_missing_load_path_fixture baseline
fi
fail_published() {
  test "$NPM_CONFIG_REGISTRY" = "$AUROTRONE_NPM_REGISTRY_UPSTREAM" || return 97
  test "$npm_config_registry" = "$NPM_CONFIG_REGISTRY" || return 97
  test "$BUN_CONFIG_REGISTRY" = "$NPM_CONFIG_REGISTRY" || return 97
  retained_state=observed
  return 19
}
status=0
aurotrone_prepublish_plugin_registry_run_published fail_published || status=$?
test "$status" = 19
test "$retained_state" = observed
test "$NPM_CONFIG_REGISTRY" = "$registry_before"
test "$npm_config_registry" = "$registry_before"
test "$BUN_CONFIG_REGISTRY" = "$registry_before"
npm install --prefix "$CANDIDATE_INSTALL" "$ROOT_TARBALL" --ignore-scripts --no-fund --no-audit --package-lock=false
node -e 'const assert=require("node:assert/strict"); for(const name of ["aurotrone","@aurotrone/ai"]) assert.equal(require(process.env.CANDIDATE_INSTALL+"/node_modules/"+name+"/package.json").provenance,"candidate");'
`,
            {
              ...fixture.env,
              PATH: `${bin}:${process.env.PATH}`,
              AUROTRONE_NPM_REGISTRY_UPSTREAM: upstream,
              HELPER: resolve(SCRIPT),
              INSTANCE_HELPER: resolve("scripts/lib/aurotrone-e2e-instance.sh"),
              MISSING_LOAD_PATH: resolve("scripts/e2e/lib/upgrade-survivor/missing-load-path.sh"),
              STAGE: stage,
              BASELINE_VERSION: baselineVersion,
              BASELINE_RAW: `aurotrone@${baselineVersion}`,
              SCENARIO: "base",
              UPDATE_RESTART_MODE: "manual",
              COMMAND_TIMEOUT: "90s",
              ARTIFACT_ROOT: root,
              BASELINE_INSTALL_LOG: join(root, "baseline.log"),
              npm_config_prefix: join(root, "baseline"),
              npm_config_cache: join(root, "cache"),
              NPM_CONFIG_USERCONFIG: "/dev/null",
              npm_config_userconfig: "/dev/null",
              PLUGIN_INSTALL: join(root, "plugin"),
              COMPANION_INSTALLS: join(root, "companion-installs"),
              READY: join(root, "ready"),
              CANDIDATE_INSTALL: join(root, "candidate"),
              ROOT_TARBALL: join(fixture.artifactDir, "aurotrone.tgz"),
            },
            { timeout: 30_000, mounted: true },
          );
          const gatewayLog = join(root, "missing-load-path/baseline-gateway.log");
          const diagnostics =
            result.stdout +
            result.stderr +
            (existsSync(gatewayLog) ? readFileSync(gatewayLog, "utf8") : "");
          expect(result.status, diagnostics).toBe(0);
          if (stage === "startup") {
            expect(
              readFileSync(join(root, "companion-installs"), "utf8").trim().split("\n"),
            ).toEqual(
              ["codex", "discord", "whatsapp"].map(
                (name) => `@aurotrone/${name}@${baselineVersion}`,
              ),
            );
          }
        },
        baselineVersion,
      );
    },
  );

  it.for([
    { caller: "run_negative_control", bridgeFreeFirstHop: false, target: "stripped" },
    { caller: "run_positive_hops", bridgeFreeFirstHop: false, target: "candidate" },
    { caller: "run_positive_hops", bridgeFreeFirstHop: true, target: "stripped" },
  ])(
    "isolates published setup before $caller with $target target",
    async ({ caller, bridgeFreeFirstHop, target }, { signal }) => {
      const version = "2026.8.1";
      const root = tempDirs.make("aurotrone-first-hop-same-version-");
      writeFileSync(join(root, "source.json"), JSON.stringify({ bridgeFreeFirstHop }));
      const fixture = registryFixture(root, ["aurotrone", "@aurotrone/ai"], version);
      const published = createTarball(root, root, "aurotrone", "published.tgz", version, {
        dependencies: { "@aurotrone/ai": version },
      });
      const source = readFileSync(
        "scripts/e2e/lib/upgrade-survivor/update-first-hop-compat.sh",
        "utf8",
      );
      const start = source.indexOf(`${caller}() {`);
      const end = source.indexOf("\n}\n", start);
      if (start < 0 || end < start) {
        throw new Error(`Missing first-hop owner ${caller}`);
      }
      await withPublishedRegistry(
        root,
        signal,
        async (upstream) => {
          const result = runShell(
            `
set -euo pipefail
source "$HELPER"
${source.slice(start, end + 3)}
registry_before="$NPM_CONFIG_REGISTRY"
baseline_installed=0
setup_lane() {
  npm install --prefix "$BASELINE_INSTALL" "$PUBLISHED_TARBALL" --ignore-scripts --no-fund --no-audit --package-lock=false
  node -e 'const assert=require("node:assert/strict"); assert.equal(require(process.env.BASELINE_INSTALL+"/node_modules/@aurotrone/ai/package.json").provenance,"published");'
  printf '123\\n' >"$ARTIFACT_DIR/$1-before.pid"
  baseline_installed=1
}
run_update() {
  test "$2" = "$EXPECTED_TARGET" || exit 1
  test "$baseline_installed" = 1 || exit 1
  test "$NPM_CONFIG_REGISTRY" = "$registry_before" || exit 1
  test "$npm_config_registry" = "$registry_before" || exit 1
  test "$BUN_CONFIG_REGISTRY" = "$registry_before" || exit 1
  npm install --prefix "$CANDIDATE_INSTALL" "$ROOT_TARBALL" --ignore-scripts --no-fund --no-audit --package-lock=false || exit 1
  node -e 'const assert=require("node:assert/strict"); for(const name of ["aurotrone","@aurotrone/ai"]) assert.equal(require(process.env.CANDIDATE_INSTALL+"/node_modules/"+name+"/package.json").provenance,"candidate");' || exit 1
  exit 0
}
"$CALLER"
`,
            {
              ...fixture.env,
              AUROTRONE_NPM_REGISTRY_UPSTREAM: upstream,
              HELPER: resolve(SCRIPT),
              CALLER: caller,
              ARTIFACT_DIR: root,
              ADMISSION_PROTOCOL: "0",
              NEGATIVE_PACKAGE: "stripped",
              CANDIDATE_PACKAGE: "candidate",
              EXPECTED_TARGET: target,
              PUBLISHED_TARBALL: published,
              BASELINE_INSTALL: join(root, "baseline"),
              CANDIDATE_INSTALL: join(root, "candidate"),
              ROOT_TARBALL: join(fixture.artifactDir, "aurotrone.tgz"),
              npm_config_cache: join(root, "cache"),
              NPM_CONFIG_USERCONFIG: "/dev/null",
              npm_config_userconfig: "/dev/null",
            },
            { timeout: 30_000, mounted: true },
          );
          expect(result.status, result.stdout + result.stderr).toBe(0);
        },
        version,
      );
    },
  );

  it.for([
    { name: "mismatched registry source", fault: "source" },
    { name: "mismatched registry digest", fault: "manifest" },
    { name: "mismatched root package digest", fault: "package" },
  ])("runs the native npm 12 workflow with $name", async ({ fault }, { signal }) => {
    const bash = resolveWorkflowBash();
    const root = tempDirs.make("aurotrone-npm12-workflow-registry-");
    const fixture = registryFixture(root, ["@aurotrone/ai"]);
    const packageDir = join(root, ".artifacts/docker-e2e-package");
    const bin = join(root, "bin");
    mkdirSync(packageDir, { recursive: true });
    mkdirSync(bin);
    symlinkSync(bash, join(bin, "bash"));
    const packageTgz = createTarball(root, packageDir, "aurotrone", "aurotrone-current.tgz");
    const installed = join(root, "installed");
    for (const file of [
      SCRIPT,
      "scripts/prepublish-plugin-registry-artifact.mjs",
      "scripts/e2e/lib/plugins/npm-registry-server.mjs",
      "scripts/lib/bounded-response.mjs",
      "scripts/lib/release-version.mjs",
      "scripts/docker/install-sh-common/version-parse.sh",
    ]) {
      mkdirSync(dirname(join(root, file)), { recursive: true });
      copyFileSync(file, join(root, file));
    }
    writeFileSync(
      join(bin, "npm"),
      '#!/bin/sh\nif [ "$1" = --version ]; then printf "12.0.2\\n"; fi\n',
      { mode: 0o755 },
    );
    writeFileSync(
      join(root, "scripts/install.sh"),
      `#!/usr/bin/env bash
set -euo pipefail
node --input-type=module <<'NODE'
import fs from "node:fs";
import path from "node:path";
const registry = process.env.NPM_CONFIG_REGISTRY;
const response = await fetch(registry + "/@aurotrone%2Fai");
const metadata = await response.json();
if (!metadata.versions[process.env.EXPECTED_DEPENDENCY_VERSION]) {
  throw new Error("Installer cannot resolve its exact dependency");
}
fs.writeFileSync(process.env.INSTALL_MARKER, registry);
const bin = path.join(process.env.NPM_CONFIG_PREFIX, "bin");
fs.mkdirSync(bin, { recursive: true });
fs.writeFileSync(path.join(bin, "aurotrone"), "#!/bin/sh\\nprintf '%s\\\\n' \\"$EXPECTED_PACKAGE_VERSION\\"\\n", { mode: 0o755 });
NODE
`,
    );
    const workflow = parse(readFileSync(".github/workflows/package-acceptance.yml", "utf8")) as {
      jobs: { npm_12_install_sh: { steps: Array<{ name: string; shell?: string; run?: string }> } };
    };
    const step = workflow.jobs.npm_12_install_sh.steps.find(
      (candidate) => candidate.name === "Run install.sh with npm 12",
    );
    if (!step?.run) {
      throw new Error("Missing native npm 12 installer step");
    }
    expect(step.shell).toBe("bash");
    const scriptPath = join(root, "npm12-workflow.sh");
    writeFileSync(scriptPath, step.run);
    await withPublishedRegistry(root, signal, async (upstream) => {
      const result = spawnSync(
        bash,
        ["--noprofile", "--norc", "-e", "-o", "pipefail", scriptPath],
        {
          cwd: root,
          encoding: "utf8",
          timeout: 30_000,
          env: {
            ...process.env,
            ...fixture.env,
            PATH: `${bin}:${process.env.PATH}`,
            RUNNER_TEMP: join(root, "runner-temp"),
            NPM_CONFIG_REGISTRY: upstream,
            npm_config_registry: upstream,
            AUROTRONE_NPM_REGISTRY_UPSTREAM: upstream,
            AUROTRONE_DOCKER_E2E_SELECTED_SHA: fault === "source" ? "b".repeat(40) : SOURCE_SHA,
            AUROTRONE_PREPUBLISH_PLUGIN_REGISTRY_MANIFEST_SHA256:
              fault === "manifest" ? "b".repeat(64) : sha256(fixture.manifestPath),
            EXPECTED_PACKAGE_SHA256: fault === "package" ? "b".repeat(64) : sha256(packageTgz),
            EXPECTED_PACKAGE_VERSION: VERSION,
            EXPECTED_DEPENDENCY_VERSION: VERSION,
            INSTALL_MARKER: installed,
          },
        },
      );
      expect(result.status, result.stdout + result.stderr).not.toBe(0);
      expect(existsSync(installed)).toBe(false);
      if (fault !== "package") {
        expect(result.stderr).toContain(
          fault === "source" ? "source SHA differs" : "manifest SHA-256 differs",
        );
      }
    });
  });

  it.for(["2026.8.1-2"])(
    "resolves stable candidate %s from an unversioned npm spec",
    async (version, { signal }) => {
      const root = tempDirs.make("aurotrone-stable-prepublish-registry-shell-");
      const registryRoot = join(root, "registry");
      const fixture = registryFixture(root, ["@aurotrone/discord"], version);
      const fixtureVersion = "2026.5.2";
      const braveTarball = createTarball(
        root,
        root,
        "@aurotrone/brave-plugin",
        `aurotrone-brave-${fixtureVersion}.tgz`,
        fixtureVersion,
      );
      await withPublishedRegistry(root, signal, (upstream) => {
        const result = runShell(
          `
set -euo pipefail
source "$HELPER"
registry_pid=""
cleanup() {
  if [ -n "$registry_pid" ]; then
    kill "$registry_pid" >/dev/null 2>&1 || true
    wait "$registry_pid" >/dev/null 2>&1 || true
  fi
}
trap cleanup EXIT
aurotrone_prepublish_plugin_registry_start_mounted \
  "$REGISTRY_ROOT" registry_pid '[]' \
  "@aurotrone/brave-plugin" "$FIXTURE_VERSION" "$BRAVE_TARBALL"
test "$(npm view @aurotrone/discord version)" = "$VERSION"
test "$(npm view @aurotrone/discord@$BASELINE_VERSION version)" = "$BASELINE_VERSION"
test "$(npm view @aurotrone/brave-plugin version)" = "$FIXTURE_VERSION"
`,
          {
            ...fixture.env,
            AUROTRONE_NPM_REGISTRY_UPSTREAM: upstream,
            BASELINE_VERSION,
            BRAVE_TARBALL: braveTarball,
            FIXTURE_VERSION: fixtureVersion,
            HELPER: SCRIPT,
            REGISTRY_ROOT: registryRoot,
            VERSION: version,
          },
        );

        expect(result.status, result.stderr).toBe(0);
      });
    },
  );
});
