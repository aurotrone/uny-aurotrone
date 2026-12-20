#!/usr/bin/env bash

if [[ ${OSTYPE:-} == darwin* && $BASH != /bin/bash ]] && ((BASH_VERSINFO[0] > 5 || (BASH_VERSINFO[0] == 5 && BASH_VERSINFO[1] >= 3))); then
  exec /bin/bash "$0" "$@"
fi
set -Eeuo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
source "$ROOT_DIR/scripts/lib/docker-e2e-package.sh"
source "$ROOT_DIR/scripts/lib/aurotrone-e2e-instance.sh"
source "$ROOT_DIR/scripts/e2e/lib/prepublish-plugin-registry.sh"
source "$ROOT_DIR/scripts/e2e/lib/bun-global-install/ai-candidate.sh"

BUN_BIN="${BUN_BIN:-bun}"
HOST_BUILD="${AUROTRONE_BUN_GLOBAL_SMOKE_HOST_BUILD:-1}"
DIST_IMAGE="${AUROTRONE_BUN_GLOBAL_SMOKE_DIST_IMAGE:-}"
PACKAGE_TGZ="${AUROTRONE_BUN_GLOBAL_SMOKE_PACKAGE_TGZ:-}"
COMMAND_TIMEOUT_MS="$(docker_e2e_read_positive_int_env AUROTRONE_BUN_GLOBAL_SMOKE_TIMEOUT_MS 180000)"
DOCKER_COMMAND_TIMEOUT="${DOCKER_COMMAND_TIMEOUT:-${AUROTRONE_BUN_GLOBAL_SMOKE_DOCKER_COMMAND_TIMEOUT:-600s}}"
AI_PACKAGE_TGZ=""
REGISTRY_PID=""
REQUIRED_REGISTRY_PACKAGES='[]'
SMOKE_DIR=""
PACK_DIR=""
MOCK_PID=""
GATEWAY_PID=""
INSTALL_LOG=""
UNTRUSTED_LOG=""
CLI_STATUS_LOG=""
CLI_PLUGINS_LOG=""
MOCK_LOG=""
MOCK_REQUEST_LOG=""
LOCAL_AGENT_LOG=""
GATEWAY_LOG=""
GATEWAY_HEALTH_LOG=""
GATEWAY_STATUS_LOG=""
GATEWAY_AGENT_LOG=""
DIRECT_BUN_LOG=""

cleanup() {
  aurotrone_e2e_stop_process "${GATEWAY_PID:-}"
  aurotrone_e2e_stop_process "${MOCK_PID:-}"
  aurotrone_e2e_stop_process "${REGISTRY_PID:-}"
  if [ -n "${SMOKE_DIR:-}" ]; then
    rm -rf "$SMOKE_DIR"
  fi
  if [ -n "${PACK_DIR:-}" ]; then
    rm -rf "$PACK_DIR"
  fi
}

dump_debug_logs() {
  local status="$1"
  echo "bun global install smoke failed with exit code $status" >&2
  aurotrone_e2e_dump_logs \
    "$INSTALL_LOG" \
    "$UNTRUSTED_LOG" \
    "$CLI_STATUS_LOG" \
    "$CLI_PLUGINS_LOG" \
    "$MOCK_LOG" \
    "$MOCK_REQUEST_LOG" \
    "$LOCAL_AGENT_LOG" \
    "$GATEWAY_LOG" \
    "$GATEWAY_HEALTH_LOG" \
    "$GATEWAY_STATUS_LOG" \
    "$GATEWAY_AGENT_LOG" \
    "$DIRECT_BUN_LOG" >&2 || true
}

trap cleanup EXIT
aurotrone_e2e_enable_failure_diagnostics

run_with_timeout() {
  local timeout_ms="$1"
  shift
  node "$ROOT_DIR/scripts/e2e/lib/bun-global-install/assertions.mjs" \
    run-with-timeout \
    "$timeout_ms" \
    "$@"
}

reserve_runtime_ports() {
  node --input-type=module <<'NODE'
import net from "node:net";

const servers = [net.createServer(), net.createServer()];
await Promise.all(
  servers.map(
    (server) =>
      new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(0, "127.0.0.1", resolve);
      }),
  ),
);
console.log(servers.map((server) => server.address().port).join(" "));
await Promise.all(servers.map((server) => new Promise((resolve) => server.close(resolve))));
NODE
}

scrub_official_external_plugin_env() {
  local env_name
  while IFS= read -r env_name; do
    unset "$env_name"
  done < <(
    node --input-type=module - \
      "$ROOT_DIR/scripts/lib/official-external-provider-catalog.json" <<'NODE'
import fs from "node:fs";

const catalog = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
const envNames = new Set();
const visit = (value) => {
  if (Array.isArray(value)) {
    value.forEach(visit);
    return;
  }
  if (!value || typeof value !== "object") {
    return;
  }
  if (Array.isArray(value.envVars)) {
    value.envVars.forEach((name) => envNames.add(name));
  }
  Object.values(value).forEach(visit);
};
visit(catalog);
console.log([...envNames].toSorted().join("\n"));
NODE
  )
}

resolve_package_tgz() {
  local -a package_args
  if [ -n "$PACKAGE_TGZ" ]; then
    if [ ! -f "$PACKAGE_TGZ" ]; then
      echo "AUROTRONE_BUN_GLOBAL_SMOKE_PACKAGE_TGZ does not exist: $PACKAGE_TGZ" >&2
      exit 1
    fi
    PACKAGE_TGZ="$(cd "$(dirname "$PACKAGE_TGZ")" && pwd)/$(basename "$PACKAGE_TGZ")"
    return 0
  fi

  if [ -n "$DIST_IMAGE" ]; then
    docker_e2e_restore_package_dist_from_image "$DIST_IMAGE"
  elif [ "$HOST_BUILD" != "0" ]; then
    echo "==> Build host package artifacts"
    pnpm build
  else
    echo "==> Skipping host build (AUROTRONE_BUN_GLOBAL_SMOKE_HOST_BUILD=0)"
  fi

  if [ ! -d "$ROOT_DIR/dist" ]; then
    echo "dist/ is missing; run pnpm build or set AUROTRONE_BUN_GLOBAL_SMOKE_DIST_IMAGE" >&2
    exit 1
  fi

  PACK_DIR="$(mktemp -d "${TMPDIR:-/tmp}/aurotrone-bun-pack.XXXXXX")"

  echo "==> Pack Aurotrone tarball"
  package_args=(
    --skip-build
    --output-dir "$PACK_DIR"
    --output-name aurotrone-current.tgz
  )
  if [[ "${AUROTRONE_BUN_GLOBAL_SMOKE_ALLOW_UNRELEASED_CHANGELOG:-true}" == "true" ]]; then
    package_args+=(--allow-unreleased-changelog)
  fi
  PACKAGE_TGZ="$(
    node scripts/package-aurotrone-for-docker.mjs "${package_args[@]}"
  )"
  if [ -z "$PACKAGE_TGZ" ] || [ ! -f "$PACKAGE_TGZ" ]; then
    echo "missing packed Aurotrone tarball" >&2
    exit 1
  fi
}

main() {
  cd "$ROOT_DIR"

  if ! command -v "$BUN_BIN" >/dev/null 2>&1; then
    echo "Bun is required for bun global install smoke; set BUN_BIN or install bun." >&2
    exit 1
  fi

  resolve_package_tgz
  if [ -z "$PACK_DIR" ]; then
    PACK_DIR="$(mktemp -d "${TMPDIR:-/tmp}/aurotrone-bun-pack.XXXXXX")"
  fi
  prepare_ai_candidate "$PACKAGE_TGZ" "$PACK_DIR"
  aurotrone_prepublish_plugin_registry_start_mounted \
    "$PACK_DIR/registry" REGISTRY_PID "$REQUIRED_REGISTRY_PACKAGES"

  local bun_path
  local bun_version
  local direct_bun_status
  local gateway_port
  local mock_port
  local aurotrone_entry
  local aurotrone_bin
  local package_root
  local runtime_label
  local success_marker
  local -a runtime_command
  bun_path="$(command -v "$BUN_BIN")"
  bun_version="$("$bun_path" --version)"
  node scripts/e2e/lib/bun-global-install/assertions.mjs assert-bun-version "$bun_version"
  SMOKE_DIR="$(mktemp -d "${TMPDIR:-/tmp}/aurotrone-bun-global.XXXXXX")"

  export HOME="$SMOKE_DIR/home"
  export BUN_INSTALL="$HOME/.bun"
  export XDG_CACHE_HOME="$SMOKE_DIR/cache"
  export AUROTRONE_NO_ONBOARD=1
  export AUROTRONE_DISABLE_UPDATE_CHECK=1
  export AUROTRONE_STATE_DIR="$SMOKE_DIR/state"
  export AUROTRONE_CONFIG_PATH="$AUROTRONE_STATE_DIR/aurotrone.json"
  scrub_official_external_plugin_env
  export OPENAI_API_KEY="aurotrone-bun-global-smoke-key"
  export AUROTRONE_GATEWAY_TOKEN="aurotrone-bun-global-smoke-token"
  export NO_COLOR=1
  mkdir -p \
    "$HOME" \
    "$BUN_INSTALL/bin" \
    "$BUN_INSTALL/install/global" \
    "$XDG_CACHE_HOME" \
    "$AUROTRONE_STATE_DIR"
  export PATH="$BUN_INSTALL/bin:$(dirname "$(command -v node)"):$PATH"


  if [ -n "$AI_PACKAGE_TGZ" ]; then
    node --input-type=module - \
      "$BUN_INSTALL/install/global/package.json" \
      "$AI_PACKAGE_TGZ" <<'NODE'
import fs from "node:fs";

const [, , packageJsonPath, aiPackageTarball] = process.argv;
fs.writeFileSync(
  packageJsonPath,
  `${JSON.stringify({ private: true, overrides: { "@aurotrone/ai": `file:${aiPackageTarball}` } })}\n`,
);
NODE
  fi

  INSTALL_LOG="$SMOKE_DIR/install.log"
  UNTRUSTED_LOG="$SMOKE_DIR/untrusted.log"
  CLI_STATUS_LOG="$SMOKE_DIR/status.json"
  CLI_PLUGINS_LOG="$SMOKE_DIR/plugins.json"
  MOCK_LOG="$SMOKE_DIR/mock-openai.log"
  MOCK_REQUEST_LOG="$SMOKE_DIR/mock-openai-requests.jsonl"
  LOCAL_AGENT_LOG="$SMOKE_DIR/local-agent.log"
  GATEWAY_LOG="$SMOKE_DIR/gateway.log"
  GATEWAY_HEALTH_LOG="$SMOKE_DIR/gateway-health.json"
  GATEWAY_STATUS_LOG="$SMOKE_DIR/gateway-status.json"
  GATEWAY_AGENT_LOG="$SMOKE_DIR/gateway-agent.log"
  DIRECT_BUN_LOG="$SMOKE_DIR/direct-bun.log"

  echo "==> Install packed Aurotrone with trusted lifecycle scripts on Bun $bun_version"
  run_with_timeout "$COMMAND_TIMEOUT_MS" \
    "$bun_path" install -g --trust "$PACKAGE_TGZ" --no-progress >"$INSTALL_LOG" 2>&1

  aurotrone_bin="$BUN_INSTALL/bin/aurotrone"
  if [ ! -x "$aurotrone_bin" ]; then
    aurotrone_bin="$(command -v aurotrone || true)"
  fi
  if [ -z "$aurotrone_bin" ] || [ ! -x "$aurotrone_bin" ]; then
    echo "Bun global install did not create an executable aurotrone binary" >&2
    exit 1
  fi
  aurotrone_entry="$(
    node -e 'const fs = require("node:fs"); process.stdout.write(fs.realpathSync(process.argv[1]));' \
      "$aurotrone_bin"
  )"
  package_root="$(dirname "$aurotrone_entry")"
  export AUROTRONE_E2E_REDACTOR_MODULE="$package_root/dist/plugin-sdk/logging-core.js"
  "$bun_path" scripts/docker/verify-fs-safe-native.mjs --package-root "$package_root" --mode require

  echo "==> Verify Aurotrone lifecycle scripts were trusted and executed"
  run_with_timeout "$COMMAND_TIMEOUT_MS" "$bun_path" pm -g untrusted >"$UNTRUSTED_LOG" 2>&1
  node scripts/e2e/lib/bun-global-install/assertions.mjs \
    assert-aurotrone-trusted \
    "$package_root" \
    "$BUN_INSTALL/install/global/package.json" \
    "$UNTRUSTED_LOG"

  echo "==> Aurotrone version through Bun global install"
  local aurotrone_version
  aurotrone_version="$(run_with_timeout "$COMMAND_TIMEOUT_MS" "$aurotrone_bin" --version)"
  printf "%s\n" "$aurotrone_version"

  echo "==> Aurotrone help through Bun global install"
  run_with_timeout "$COMMAND_TIMEOUT_MS" "$aurotrone_bin" --help >/dev/null

  run_installed_cli() {
    run_with_timeout "$COMMAND_TIMEOUT_MS" "${runtime_command[@]}" "$@"
  }

  echo "==> Installed package entry under Bun"
  if run_with_timeout "$COMMAND_TIMEOUT_MS" \
    "$bun_path" "$aurotrone_entry" --version >"$DIRECT_BUN_LOG" 2>&1; then
    cat "$DIRECT_BUN_LOG"
    runtime_command=("$bun_path" "$aurotrone_entry")
    runtime_label="Bun"
    run_installed_cli --help >/dev/null
    pushd "$HOME" >/dev/null
    run_with_timeout "$COMMAND_TIMEOUT_MS" "$bun_path" run --bun aurotrone --version
    popd >/dev/null
  else
    direct_bun_status=$?
    if ! grep -Fq "Bun runtime is unsupported" "$DIRECT_BUN_LOG" || \
      ! grep -Fq "node:sqlite" "$DIRECT_BUN_LOG"; then
      cat "$DIRECT_BUN_LOG" >&2
      return "$direct_bun_status"
    fi
    echo "==> Candidate explicitly requires Node runtime; continuing with Bun-installed launcher"
    cat "$DIRECT_BUN_LOG"
    runtime_command=("$aurotrone_bin")
    runtime_label="Node"
  fi

  echo "==> Aurotrone image providers under $runtime_label"
  local providers_json
  providers_json="$(run_installed_cli infer image providers --json)"
  AUROTRONE_IMAGE_PROVIDERS_JSON="$providers_json" node scripts/e2e/lib/bun-global-install/assertions.mjs assert-image-providers

  read -r gateway_port mock_port < <(reserve_runtime_ports)
  success_marker="AUROTRONE_BUN_GLOBAL_RUNTIME_OK"
  export SUCCESS_MARKER="$success_marker" MOCK_REQUEST_LOG
  node scripts/e2e/lib/bun-global-install/assertions.mjs \
    configure-runtime \
    "$AUROTRONE_CONFIG_PATH" \
    "$mock_port" \
    "$gateway_port"

  echo "==> Representative CLI state under $runtime_label"
  run_installed_cli status --json >"$CLI_STATUS_LOG" 2>&1
  run_installed_cli plugins list --json >"$CLI_PLUGINS_LOG" 2>&1

  echo "==> Local mocked agent turn under $runtime_label"
  MOCK_PID="$(aurotrone_e2e_start_mock_openai "$mock_port" "$MOCK_LOG")"
  aurotrone_e2e_wait_mock_openai "$mock_port"
  : >"$MOCK_REQUEST_LOG"
  run_installed_cli agent --local \
    --agent main \
    --session-id bun-global-local-agent \
    --message "Return marker $success_marker" \
    --thinking off \
    --json >"$LOCAL_AGENT_LOG" 2>&1
  node scripts/e2e/lib/bun-global-install/assertions.mjs \
    assert-agent-turn \
    "$success_marker" \
    "$LOCAL_AGENT_LOG" \
    "$MOCK_REQUEST_LOG"

  echo "==> Gateway health and mocked agent turn under $runtime_label"
  : >"$MOCK_REQUEST_LOG"
  GATEWAY_PID="$(
    aurotrone_e2e_start_tracked_process \
      "$GATEWAY_LOG" \
      "${runtime_command[@]}" \
      gateway \
      --port "$gateway_port" \
      --bind loopback
  )"
  aurotrone_e2e_wait_gateway_ready "$GATEWAY_PID" "$GATEWAY_LOG" 300 "$gateway_port"
  run_installed_cli gateway health \
    --token "$AUROTRONE_GATEWAY_TOKEN" \
    --json >"$GATEWAY_HEALTH_LOG" 2>&1
  run_installed_cli agent \
    --agent main \
    --session-id bun-global-gateway-agent \
    --message "Return marker $success_marker" \
    --thinking off \
    --json >"$GATEWAY_AGENT_LOG" 2>&1
  node scripts/e2e/lib/bun-global-install/assertions.mjs \
    assert-agent-turn \
    "$success_marker" \
    "$GATEWAY_AGENT_LOG" \
    "$MOCK_REQUEST_LOG"
  run_installed_cli gateway call status \
    --params '{"includeChannelSummary":false}' \
    --token "$AUROTRONE_GATEWAY_TOKEN" \
    --json >"$GATEWAY_STATUS_LOG" 2>&1
  node scripts/e2e/lib/bun-global-install/assertions.mjs \
    assert-gateway-diagnostics \
    "$GATEWAY_STATUS_LOG"

  echo "bun-global-install-smoke: Bun $bun_version install with $runtime_label CLI, local agent, and Gateway runtime OK"

  if [ -n "${AUROTRONE_BUN_GLOBAL_SMOKE_PROOF_PATH:-}" ]; then
    node --input-type=module - \
      "$AUROTRONE_BUN_GLOBAL_SMOKE_PROOF_PATH" \
      "$bun_path" \
      "$aurotrone_bin" \
      "$aurotrone_version" \
      "$runtime_label" \
      "$package_root" <<'NODE'
import fs from "node:fs";
import path from "node:path";

const [, , proofPath, bunPath, aurotronePath, aurotroneVersion, runtime, installedPackageRoot] = process.argv;
const installedPackageVersion = JSON.parse(
  fs.readFileSync(path.join(installedPackageRoot, "package.json"), "utf8"),
).version;
fs.mkdirSync(path.dirname(proofPath), { recursive: true });
fs.writeFileSync(
  proofPath,
  `${JSON.stringify({ bunPath, aurotronePath, aurotroneVersion, runtime, installedPackageRoot, installedPackageVersion }, null, 2)}\n`,
);
NODE
  fi
}

main "$@"
