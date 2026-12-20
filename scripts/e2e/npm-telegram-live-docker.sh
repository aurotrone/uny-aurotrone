#!/usr/bin/env bash

if [[ ${OSTYPE:-} == darwin* && $BASH != /bin/bash ]] && ((BASH_VERSINFO[0] > 5 || (BASH_VERSINFO[0] == 5 && BASH_VERSINFO[1] >= 3))); then
  exec /bin/bash "$0" "$@"
fi


set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
source "$ROOT_DIR/scripts/lib/docker-e2e-image.sh"
source "$ROOT_DIR/scripts/e2e/lib/prepublish-plugin-registry.sh"

IMAGE_NAME="$(docker_e2e_resolve_image "aurotrone-npm-telegram-live-e2e" AUROTRONE_NPM_TELEGRAM_LIVE_E2E_IMAGE)"
DOCKER_TARGET="${AUROTRONE_NPM_TELEGRAM_DOCKER_TARGET:-build}"
PACKAGE_SPEC="${AUROTRONE_NPM_TELEGRAM_PACKAGE_SPEC:-aurotrone@beta}"
PACKAGE_TGZ="${AUROTRONE_NPM_TELEGRAM_PACKAGE_TGZ:-${AUROTRONE_CURRENT_PACKAGE_TGZ:-}}"
PACKAGE_DIR="${AUROTRONE_NPM_TELEGRAM_PACKAGE_DIR:-}"
PREPUBLISH_PLUGIN_REGISTRY_DIR="${AUROTRONE_PREPUBLISH_PLUGIN_REGISTRY_DIR:-}"
PACKAGE_LABEL="${AUROTRONE_NPM_TELEGRAM_PACKAGE_LABEL:-}"
RUN_ID="${AUROTRONE_NPM_TELEGRAM_RUN_ID:-$(date -u +%Y%m%dT%H%M%SZ)-$$}"
OUTPUT_DIR="${AUROTRONE_NPM_TELEGRAM_OUTPUT_DIR:-.artifacts/qa-e2e/npm-telegram-live/$RUN_ID}"
case "$OUTPUT_DIR" in
  /*) OUTPUT_DIR_HOST="$OUTPUT_DIR" ;;
  *) OUTPUT_DIR_HOST="$ROOT_DIR/$OUTPUT_DIR" ;;
esac
OUTPUT_DIR_CONTAINER_RELATIVE=".artifacts/qa-e2e/npm-telegram-live-output"
OUTPUT_DIR_CONTAINER="/app/$OUTPUT_DIR_CONTAINER_RELATIVE"
upgrade_scenario="telegram-published-upgrade-bindings"
upgrade_selected=0
selected_scenarios="${AUROTRONE_NPM_TELEGRAM_SCENARIOS:-}"
case ",${selected_scenarios//[[:space:]]/,}," in
  *",$upgrade_scenario,"*)
    if [ "${AUROTRONE_NPM_TELEGRAM_SCENARIOS:-}" != "$upgrade_scenario" ]; then
      echo "$upgrade_scenario must run alone against one published baseline" >&2
      exit 1
    fi
    upgrade_selected=1
    ;;
esac

validate_aurotrone_package_spec() {
  local spec="$1"
  if [[ "$spec" == aurotrone@alpha ]]; then
    echo "Alpha releases are retired; use a beta prerelease instead." >&2
    exit 1
  fi
  if [[ "$spec" =~ ^aurotrone@(beta|latest|[0-9]{4}\.[1-9][0-9]*\.[1-9][0-9]*(-[1-9][0-9]*|-(alpha|beta)\.[1-9][0-9]*)?)$ ]]; then
    return 0
  fi
  echo "AUROTRONE_NPM_TELEGRAM_PACKAGE_SPEC must be aurotrone@beta, aurotrone@latest, or an exact Aurotrone release version; got: $spec" >&2
  exit 1
}

resolve_package_tgz() {
  local candidate="$1"
  if [ -z "$candidate" ]; then
    return 0
  fi
  if [ ! -f "$candidate" ]; then
    echo "AUROTRONE_NPM_TELEGRAM_PACKAGE_TGZ must point to an existing .tgz file; got: $candidate" >&2
    exit 1
  fi
  case "$candidate" in
    *.tgz) ;;
    *)
      echo "AUROTRONE_NPM_TELEGRAM_PACKAGE_TGZ must point to a .tgz file; got: $candidate" >&2
      exit 1
      ;;
  esac
  local dir
  local base
  dir="$(cd "$(dirname "$candidate")" && pwd)"
  base="$(basename "$candidate")"
  printf "%s/%s" "$dir" "$base"
}

resolve_package_dir() {
  local candidate="$1"
  local env_name="$2"
  if [ -z "$candidate" ]; then
    return 0
  fi
  if [ ! -d "$candidate" ]; then
    echo "$env_name must point to an existing directory; got: $candidate" >&2
    exit 1
  fi
  (cd "$candidate" && pwd)
}

read_package_version() {
  tar -xOf "$1" package/package.json |
    node -e '
let raw = "";
process.stdin.on("data", (chunk) => (raw += chunk));
process.stdin.on("end", () => {
  const version = JSON.parse(raw).version;
  if (typeof version !== "string" || !version) {
    throw new Error("package tarball is missing a version");
  }
  process.stdout.write(version);
});
'
}

package_mount_args=()
registry_helper_mount_args=()
prepublish_registry_mount_args=()
package_install_source="$PACKAGE_SPEC"
package_source_kind="npm-package"
resolved_package_tgz="$(resolve_package_tgz "$PACKAGE_TGZ")"
resolved_package_dir="$(resolve_package_dir "$PACKAGE_DIR" AUROTRONE_NPM_TELEGRAM_PACKAGE_DIR)"
resolved_prepublish_plugin_registry_dir="$(
  resolve_package_dir "$PREPUBLISH_PLUGIN_REGISTRY_DIR" AUROTRONE_PREPUBLISH_PLUGIN_REGISTRY_DIR
)"
if [ -n "$resolved_package_dir" ]; then
  if [ -z "$resolved_package_tgz" ]; then
    echo "AUROTRONE_NPM_TELEGRAM_PACKAGE_DIR requires AUROTRONE_NPM_TELEGRAM_PACKAGE_TGZ" >&2
    exit 1
  fi
  case "$resolved_package_tgz" in
    "$resolved_package_dir"/*) ;;
    *)
      echo "AUROTRONE_NPM_TELEGRAM_PACKAGE_TGZ must be inside AUROTRONE_NPM_TELEGRAM_PACKAGE_DIR" >&2
      exit 1
      ;;
  esac
  package_install_source="aurotrone@$(read_package_version "$resolved_package_tgz")"
  package_source_kind="prepared-package-set"
  package_mount_args=(-v "$resolved_package_dir:/package-under-test:ro")
  registry_helper_mount_args=(
    -v "$ROOT_DIR/scripts/lib/bounded-response.mjs:/tmp/lib/bounded-response.mjs:ro"
    -v "$ROOT_DIR/scripts/e2e/lib/plugins/npm-registry-server.mjs:/tmp/aurotrone-e2e/lib/plugins/npm-registry-server.mjs:ro"
  )
elif [ -n "$resolved_package_tgz" ]; then
  package_install_source="/package-under-test/$(basename "$resolved_package_tgz")"
  package_source_kind="packed-tarball"
  package_mount_args=(-v "$resolved_package_tgz:$package_install_source:ro")
else
  validate_aurotrone_package_spec "$PACKAGE_SPEC"
fi
if [ -n "$resolved_prepublish_plugin_registry_dir" ]; then
  aurotrone_prepublish_plugin_registry_configure_docker_args "$resolved_prepublish_plugin_registry_dir"
  prepublish_registry_mount_args=("${AUROTRONE_PREPUBLISH_PLUGIN_REGISTRY_DOCKER_ARGS[@]}")
fi
if [ -z "$PACKAGE_LABEL" ]; then
  if [ -n "$resolved_package_tgz" ]; then
    PACKAGE_LABEL="$(basename "$resolved_package_tgz")"
  else
    PACKAGE_LABEL="$PACKAGE_SPEC"
  fi
fi

upgrade_mount_args=()
upgrade_candidate=""
package_install_label="$PACKAGE_LABEL"
if [ "$upgrade_selected" = "1" ]; then
  if [ "${AUROTRONE_NPM_TELEGRAM_PROVIDER_MODE:-mock-openai}" != "mock-openai" ]; then
    echo "$upgrade_scenario requires the deterministic mock-openai provider" >&2
    exit 1
  fi
  if [ -z "$resolved_package_tgz" ] || [ -n "$resolved_package_dir" ]; then
    echo "$upgrade_scenario requires one candidate tarball, not a package set" >&2
    exit 1
  fi
  if [[ ! "$PACKAGE_SPEC" =~ ^aurotrone@[0-9]{4}\.[1-9][0-9]*\.[1-9][0-9]*(-[1-9][0-9]*|-(alpha|beta)\.[1-9][0-9]*)?$ ]]; then
    echo "$upgrade_scenario requires package_spec to name an exact published baseline" >&2
    exit 1
  fi


  upgrade_candidate="$package_install_source"
  upgrade_mount_args=("${package_mount_args[@]}")
  package_install_source="$PACKAGE_SPEC"
  package_install_label="$PACKAGE_SPEC (published upgrade baseline)"
fi

credential_source="$(printf '%s' "${AUROTRONE_NPM_TELEGRAM_CREDENTIAL_SOURCE:-${AUROTRONE_QA_CREDENTIAL_SOURCE:-convex}}")"
credential_role="$(printf '%s' "${AUROTRONE_NPM_TELEGRAM_CREDENTIAL_ROLE:-${AUROTRONE_QA_CREDENTIAL_ROLE:-}}")"
if [ -z "$credential_role" ] && [ "$credential_source" = "convex" ]; then
  if [ -n "${CI:-}" ]; then
    credential_role="ci"
  else
    credential_role="maintainer"
  fi
fi

validate_credential_preflight() {
  if [ "${AUROTRONE_NPM_TELEGRAM_SKIP_CREDENTIAL_PREFLIGHT:-0}" = "1" ]; then
    return 0
  fi
  if [ "$credential_source" = "convex" ]; then
    if [ -z "${AUROTRONE_QA_CONVEX_SITE_URL:-}" ]; then
      echo "Missing required env for Convex credential mode: AUROTRONE_QA_CONVEX_SITE_URL" >&2
      exit 1
    fi
    if [ "$credential_role" = "ci" ]; then
      if [ -z "${AUROTRONE_QA_CONVEX_SECRET_CI:-}" ]; then
        echo "Missing required env for Convex ci credential mode: AUROTRONE_QA_CONVEX_SECRET_CI" >&2
        exit 1
      fi
      return 0
    fi
    if [ "$credential_role" = "maintainer" ]; then
      if [ -z "${AUROTRONE_QA_CONVEX_SECRET_MAINTAINER:-}" ]; then
        echo "Missing required env for Convex maintainer credential mode: AUROTRONE_QA_CONVEX_SECRET_MAINTAINER" >&2
        exit 1
      fi
      return 0
    fi
    if [ -z "${AUROTRONE_QA_CONVEX_SECRET_CI:-}" ] && [ -z "${AUROTRONE_QA_CONVEX_SECRET_MAINTAINER:-}" ]; then
      echo "Missing required env for Convex credential mode: AUROTRONE_QA_CONVEX_SECRET_CI or AUROTRONE_QA_CONVEX_SECRET_MAINTAINER" >&2
      exit 1
    fi
    return 0
  fi

  echo "Telegram package QA requires Convex credential mode." >&2
  exit 1
}

validate_credential_preflight

docker_e2e_build_or_reuse "$IMAGE_NAME" npm-telegram-live "$ROOT_DIR/scripts/e2e/Dockerfile" "$ROOT_DIR" "$DOCKER_TARGET"

mkdir -p "$ROOT_DIR/.artifacts/qa-e2e"
mkdir -p "$OUTPUT_DIR_HOST"
npm_prefix_host="$(mktemp -d "$ROOT_DIR/.artifacts/qa-e2e/npm-telegram-live-prefix.XXXXXX")"

chmod a+rwx "$npm_prefix_host"
harness_root="$(mktemp -d "$ROOT_DIR/.artifacts/qa-e2e/npm-telegram-live-harness.XXXXXX")"
harness_package_json="$harness_root/package.json"
cp "$ROOT_DIR/package.json" "$harness_package_json"
node --import tsx "$ROOT_DIR/scripts/e2e/lib/npm-telegram-live/prepare-package.mts" "$harness_package_json"
cleanup() {
  local rc=$?
  trap - EXIT


  if ! docker_e2e_docker_with_timeout 30s run --rm --network none --user 0:0 \
    -v "$OUTPUT_DIR_HOST:/output" -v "$npm_prefix_host:/npm-global" "$IMAGE_NAME" \
    find -P /output /npm-global -exec chown -h "$(id -u):$(id -g)" '{}' +; then
    echo "Could not return Telegram artifacts and npm prefix to the host user." >&2
    if [ "$rc" -eq 0 ]; then
      rc=1
    fi
  fi
  if ! rm -rf -- "$npm_prefix_host" "$harness_root" 2>/dev/null; then
    echo "Could not fully remove Telegram npm prefix or harness scratch directory." >&2
    if [ "$rc" -eq 0 ]; then
      rc=1
    fi
  fi
  if ! printf 'schema=1\nexit_code=%s\nlive_output=job_log\n' "$rc" > "$OUTPUT_DIR_HOST/run-metadata.txt"; then
    echo "Could not write Telegram run metadata." >&2
    if [ "$rc" -eq 0 ]; then
      rc=1
    fi
  fi
  exit "$rc"
}
trap cleanup EXIT



if ! docker_e2e_docker_with_timeout 30s run --rm --network none --user 0:0 \
  -v "$OUTPUT_DIR_HOST:/output" "$IMAGE_NAME" chown -h appuser:appuser /output; then
  echo "Could not prepare Telegram artifacts for the container user." >&2
  exit 1
fi

docker_env=(
  -e COREPACK_ENABLE_DOWNLOAD_PROMPT=0
  -e AUROTRONE_E2E_COMMAND_TIMEOUT="${AUROTRONE_E2E_COMMAND_TIMEOUT:-300s}"
  -e TMPDIR=/tmp
  -e AUROTRONE_NPM_TELEGRAM_PACKAGE_SPEC="$PACKAGE_SPEC"
  -e AUROTRONE_NPM_TELEGRAM_PACKAGE_LABEL="$PACKAGE_LABEL"
  -e AUROTRONE_NPM_TELEGRAM_OUTPUT_DIR="$OUTPUT_DIR_CONTAINER_RELATIVE"
  -e AUROTRONE_QA_PACKAGE_SOURCE="$package_install_source"
  -e AUROTRONE_QA_PACKAGE_SOURCE_KIND="$package_source_kind"
  -e AUROTRONE_QA_RUNNER="${AUROTRONE_QA_RUNNER:-docker}"
  -e AUROTRONE_NPM_TELEGRAM_FAST="${AUROTRONE_NPM_TELEGRAM_FAST:-1}"
  -e AUROTRONE_NPM_TELEGRAM_UPGRADE_CANDIDATE="$upgrade_candidate"
)

forward_env_if_set() {
  local key="$1"
  if [ -n "${!key:-}" ]; then
    docker_env+=(-e "$key")
  fi
}

if [ -n "$credential_source" ]; then
  docker_env+=(-e AUROTRONE_QA_CREDENTIAL_SOURCE="$credential_source")
fi
if [ -n "$credential_role" ]; then
  docker_env+=(-e AUROTRONE_QA_CREDENTIAL_ROLE="$credential_role")
fi
for key in \
  OPENAI_API_KEY \
  ANTHROPIC_API_KEY \
  GEMINI_API_KEY \
  GOOGLE_API_KEY \
  AUROTRONE_LIVE_OPENAI_KEY \
  AUROTRONE_LIVE_ANTHROPIC_KEY \
  AUROTRONE_LIVE_GEMINI_KEY \
  AUROTRONE_QA_CONVEX_SITE_URL \
  AUROTRONE_QA_CONVEX_SECRET_CI \
  AUROTRONE_QA_CONVEX_SECRET_MAINTAINER \
  AUROTRONE_QA_CREDENTIAL_LEASE_TTL_MS \
  AUROTRONE_QA_CREDENTIAL_HEARTBEAT_INTERVAL_MS \
  AUROTRONE_QA_CREDENTIAL_ACQUIRE_TIMEOUT_MS \
  AUROTRONE_QA_CREDENTIAL_HTTP_TIMEOUT_MS \
  AUROTRONE_QA_CONVEX_ENDPOINT_PREFIX \
  AUROTRONE_QA_CREDENTIAL_OWNER_ID \
  AUROTRONE_QA_ALLOW_INSECURE_HTTP \
  AUROTRONE_QA_REDACT_PUBLIC_METADATA \
  AUROTRONE_QA_PACKAGE_SOURCE_SHA \
  AUROTRONE_QA_TELEGRAM_CANARY_TIMEOUT_MS \
  AUROTRONE_QA_TELEGRAM_SCENARIO_TIMEOUT_MS \
  AUROTRONE_QA_SUITE_PROGRESS \
  AUROTRONE_NPM_TELEGRAM_PROVIDER_MODE \
  AUROTRONE_NPM_TELEGRAM_MODEL \
  AUROTRONE_NPM_TELEGRAM_ALT_MODEL \
  AUROTRONE_NPM_TELEGRAM_SCENARIOS \
  AUROTRONE_NPM_TELEGRAM_OMIT_DEFAULT_SCENARIOS \
  AUROTRONE_NPM_TELEGRAM_RTT_SAMPLES \
  AUROTRONE_NPM_TELEGRAM_RTT_CHECKS \
  AUROTRONE_NPM_TELEGRAM_RTT_TIMEOUT_MS \
  AUROTRONE_NPM_TELEGRAM_RTT_MAX_FAILURES \
  AUROTRONE_NPM_TELEGRAM_SKIP_HOTPATH \
  AUROTRONE_NPM_TELEGRAM_SUT_ACCOUNT \
  AUROTRONE_NPM_TELEGRAM_ALLOW_FAILURES \
  AUROTRONE_ALLOW_OLDER_BINARY_DESTRUCTIVE_ACTIONS; do
  forward_env_if_set "$key"
done

echo "Running package Telegram live Docker E2E ($PACKAGE_LABEL)..."
run_logged_print_heartbeat "npm-telegram-package-install" 60 docker_e2e_docker_run_cmd run --rm \
  -e COREPACK_ENABLE_DOWNLOAD_PROMPT=0 \
  -e AUROTRONE_E2E_NPM_INSTALL_TIMEOUT="${AUROTRONE_E2E_NPM_INSTALL_TIMEOUT:-600s}" \
  -e AUROTRONE_NPM_TELEGRAM_INSTALL_SOURCE="$package_install_source" \
  -e AUROTRONE_NPM_TELEGRAM_PACKAGE_LABEL="$package_install_label" \
  -e AUROTRONE_NPM_TELEGRAM_INSTALL_PUBLISHED_BASELINE="$upgrade_selected" \
  -e AUROTRONE_NPM_TELEGRAM_PACKAGE_SET="$([ -n "$resolved_package_dir" ] && printf 1 || printf 0)" \
  ${package_mount_args[@]+"${package_mount_args[@]}"} \
  ${registry_helper_mount_args[@]+"${registry_helper_mount_args[@]}"} \
  ${prepublish_registry_mount_args[@]+"${prepublish_registry_mount_args[@]}"} \
  -v "$npm_prefix_host:/npm-global" \
  -i "$IMAGE_NAME" bash -s <<'EOF'
set -euo pipefail

if [ "${AUROTRONE_NPM_TELEGRAM_INSTALL_PUBLISHED_BASELINE:-0}" = "1" ]; then
  source /opt/aurotrone-e2e/scripts/e2e/lib/prepublish-plugin-registry.sh
fi
export HOME="$(mktemp -d "/tmp/aurotrone-npm-telegram-install.XXXXXX")"
export NPM_CONFIG_PREFIX="/npm-global"
export PATH="$NPM_CONFIG_PREFIX/bin:$PATH"

install_source="${AUROTRONE_NPM_TELEGRAM_INSTALL_SOURCE:?missing AUROTRONE_NPM_TELEGRAM_INSTALL_SOURCE}"
package_label="${AUROTRONE_NPM_TELEGRAM_PACKAGE_LABEL:-$install_source}"
echo "Installing ${package_label} from ${install_source}..."

registry_pid=""
registry_log=""
cleanup_registry() {
  if [ -n "$registry_pid" ]; then
    kill "$registry_pid" >/dev/null 2>&1 || true
    wait "$registry_pid" >/dev/null 2>&1 || true
  fi
  if [ -n "$registry_log" ]; then
    rm -f "$registry_log"
  fi
}
trap cleanup_registry EXIT

if [ "${AUROTRONE_NPM_TELEGRAM_PACKAGE_SET:-0}" = "1" ]; then
  shopt -s nullglob
  package_tgzs=(/package-under-test/*.tgz)
  shopt -u nullglob
  if [ "${#package_tgzs[@]}" -eq 0 ]; then
    echo "prepared package set contains no tgz files" >&2
    exit 1
  fi
  registry_args=()
  for package_tgz in "${package_tgzs[@]}"; do
    package_metadata="$(
      tar -xOf "$package_tgz" package/package.json |
        node -e '
let raw = "";
process.stdin.on("data", (chunk) => (raw += chunk));
process.stdin.on("end", () => {
  const pkg = JSON.parse(raw);
  if (typeof pkg.name !== "string" || !pkg.name || typeof pkg.version !== "string" || !pkg.version) {
    throw new Error("package tarball is missing name or version");
  }
  process.stdout.write(`${pkg.name}\n${pkg.version}\n`);
});
'
    )"
    package_fields=()
    while IFS= read -r package_field; do
      package_fields+=("$package_field")
    done <<<"$package_metadata"
    registry_args+=("${package_fields[0]}" "${package_fields[1]}" "$package_tgz")
  done
  registry_port_file="$(mktemp)"
  registry_log="$(mktemp)"
  AUROTRONE_NPM_REGISTRY_UPSTREAM="${AUROTRONE_PREPUBLISH_PLUGIN_REGISTRY_URL:-https://registry.npmjs.org}" \
    node /tmp/aurotrone-e2e/lib/plugins/npm-registry-server.mjs \
    "$registry_port_file" \
    "${registry_args[@]}" >"$registry_log" 2>&1 &
  registry_pid=$!
  for _ in $(seq 1 100); do
    if [ -s "$registry_port_file" ]; then
      break
    fi
    if ! kill -0 "$registry_pid" >/dev/null 2>&1; then
      cat "$registry_log" >&2
      exit 1
    fi
    sleep 0.1
  done
  if [ ! -s "$registry_port_file" ]; then
    cat "$registry_log" >&2
    echo "prepared package registry did not start" >&2
    exit 1
  fi
  registry_url="http://127.0.0.1:$(cat "$registry_port_file")"
  rm -f "$registry_port_file"
  export NPM_CONFIG_REGISTRY="$registry_url"
  export npm_config_registry="$registry_url"
fi

npm_install_timeout="${AUROTRONE_E2E_NPM_INSTALL_TIMEOUT:-600s}"
run_npm_install() {
  if [ -z "$npm_install_timeout" ] || [ "$npm_install_timeout" = "0" ]; then
    npm install -g "$install_source" --no-fund --no-audit
    return
  fi

  local timeout_bin=""
  if command -v timeout >/dev/null 2>&1; then
    timeout_bin="timeout"
  elif command -v gtimeout >/dev/null 2>&1; then
    timeout_bin="gtimeout"
  fi
  if [ -z "$timeout_bin" ]; then
    echo "timeout or gtimeout is required for AUROTRONE_E2E_NPM_INSTALL_TIMEOUT=$npm_install_timeout" >&2
    return 127
  fi

  if "$timeout_bin" --kill-after=1s 1s true >/dev/null 2>&1; then
    "$timeout_bin" --kill-after=30s "$npm_install_timeout" npm install -g "$install_source" --no-fund --no-audit
  else
    "$timeout_bin" "$npm_install_timeout" npm install -g "$install_source" --no-fund --no-audit
  fi
}
if [ "${AUROTRONE_NPM_TELEGRAM_INSTALL_PUBLISHED_BASELINE:-0}" = "1" ]; then
  aurotrone_prepublish_plugin_registry_run_published run_npm_install
else
  run_npm_install
fi

command -v aurotrone
aurotrone --version
EOF



command_scenario_mount_args=()
if [ -n "${AUROTRONE_NPM_TELEGRAM_COMMAND_SCENARIO:-}" ]; then
  if [ ! -f "$AUROTRONE_NPM_TELEGRAM_COMMAND_SCENARIO" ]; then
    echo "Frozen Telegram command scenario is missing" >&2
    exit 1
  fi
  command_scenario_mount_args=(-v "$AUROTRONE_NPM_TELEGRAM_COMMAND_SCENARIO:/app/qa/scenarios/channels/telegram-repeated-command-authorization.yaml:ro")
fi
if [ -n "${AUROTRONE_NPM_TELEGRAM_CONTEXT_SCENARIO:-}" ]; then
  if [ ! -f "$AUROTRONE_NPM_TELEGRAM_CONTEXT_SCENARIO" ]; then
    echo "Frozen Telegram context scenario is missing" >&2
    exit 1
  fi
  command_scenario_mount_args+=(-v "$AUROTRONE_NPM_TELEGRAM_CONTEXT_SCENARIO:/app/qa/scenarios/channels/telegram-context-command.yaml:ro")
fi
run_logged_print_heartbeat "npm-telegram-live-suite" 60 docker_e2e_run_with_harness \
  "${docker_env[@]}" \
  -v "$ROOT_DIR/.artifacts:/app/.artifacts" \
  -v "$OUTPUT_DIR_HOST:$OUTPUT_DIR_CONTAINER" \
  -v "$harness_package_json:/app/package.json:ro" \
  -v "$harness_package_json:/app/extensions/qa-lab/node_modules/aurotrone/package.json:ro" \
  -v "$ROOT_DIR/dist:/app/dist:ro" \
  -v "$ROOT_DIR/node_modules:/trusted-harness/node_modules:ro" \
  -v "$ROOT_DIR/packages:/app/packages:ro" \
  -v "$ROOT_DIR/extensions:/app/extensions:ro" \
  -v "$ROOT_DIR/.agents:/app/.agents:ro" \
  -v "$ROOT_DIR/taxonomy.yaml:/app/taxonomy.yaml:ro" \
  -v "$ROOT_DIR/qa/scenarios:/app/qa/scenarios:ro" \
  ${command_scenario_mount_args[@]+"${command_scenario_mount_args[@]}"} \
  ${upgrade_mount_args[@]+"${upgrade_mount_args[@]}"} \
  ${prepublish_registry_mount_args[@]+"${prepublish_registry_mount_args[@]}"} \
  -v "$npm_prefix_host:/npm-global" \
  -i "$IMAGE_NAME" bash -s <<'EOF'
set -Eeuo pipefail
source scripts/lib/aurotrone-e2e-instance.sh
source scripts/e2e/lib/prepublish-plugin-registry.sh

runtime_home="$(mktemp -d "/tmp/aurotrone-npm-telegram-runtime.XXXXXX")"
export HOME="$runtime_home"
export NPM_CONFIG_PREFIX="/npm-global"
export PATH="$NPM_CONFIG_PREFIX/bin:$PATH"
export AUROTRONE_NPM_TELEGRAM_REPO_ROOT="/app"
export AUROTRONE_NPM_TELEGRAM_PACKAGE_VERSION="$(node -e 'const pkg = require("/npm-global/lib/node_modules/aurotrone/package.json"); process.stdout.write(pkg.version)')"
sut_command="/npm-global/bin/aurotrone"
plugin_registry_pid=""

cleanup_recovery() {
  aurotrone_e2e_stop_process "${plugin_registry_pid:-}"
}
trap cleanup_recovery EXIT

dump_debug_logs() {
  local status="$1"
  echo "installed-package onboarding recovery hot path failed with exit code $status" >&2
  for file in \
    /tmp/aurotrone-npm-telegram-onboard.json \
    /tmp/aurotrone-npm-telegram-codex-install.log \
    /tmp/aurotrone-npm-telegram-channel-add.log \
    /tmp/aurotrone-npm-telegram-doctor-fix.log \
    /tmp/aurotrone-npm-telegram-doctor-check.log \
    /tmp/aurotrone-npm-telegram-plugin-registry/server.log; do
    if [ -f "$file" ]; then
      echo "--- $file ---" >&2
      aurotrone_e2e_print_log "$file" >&2
    fi
  done
}
aurotrone_e2e_enable_failure_diagnostics

test -x "$sut_command"
aurotrone_e2e_run_command "$sut_command" --version
mkdir -p /app/node_modules
link_harness_dependency() {
  local source="$1"
  local name="$2"
  local target="/app/node_modules/$name"
  mkdir -p "$(dirname "$target")"
  ln -sfnT "$source" "$target"
}

# External dependencies resolve from the trusted install, not the candidate.
for dependency_dir in /trusted-harness/node_modules/* /trusted-harness/node_modules/.[!.]*; do
  [ -e "$dependency_dir" ] || continue
  dependency_name="$(basename "$dependency_dir")"
  case "$dependency_name" in
    .bin | aurotrone)
      continue
      ;;
    @*)
      [ -d "$dependency_dir" ] || continue
      for scoped_dependency_dir in "$dependency_dir"/*; do
        [ -e "$scoped_dependency_dir" ] || continue
        scoped_dependency_name="$(basename "$scoped_dependency_dir")"
        link_harness_dependency \
          "$scoped_dependency_dir" \
          "$dependency_name/$scoped_dependency_name"
      done
      ;;
    *)
      link_harness_dependency "$dependency_dir" "$dependency_name"
      ;;
  esac
done

# Workspace links must resolve under /app even when pnpm linked them relative to
# the checkout path used by the workflow.
for workspace_dir in /app/packages/* /app/extensions/*; do
  [ -f "$workspace_dir/package.json" ] || continue
  workspace_name="$(node -e \
    'const fs = require("node:fs"); const pkg = JSON.parse(fs.readFileSync(process.argv[1], "utf8")); process.stdout.write(pkg.name || "");' \
    "$workspace_dir/package.json")"
  [ -n "$workspace_name" ] || continue
  link_harness_dependency "$workspace_dir" "$workspace_name"
done
link_harness_dependency /app aurotrone

if [ -n "${AUROTRONE_NPM_TELEGRAM_UPGRADE_CANDIDATE:-}" ]; then
  # The mounted-registry entrypoint already owns this container's registry.
  # The upgrade command preserves its npm settings through the normal updater.
  trap - ERR
  node .agents/skills/telegram-e2e-userbot/scripts/run-published-upgrade-user-e2e.mjs \
    --candidate "$AUROTRONE_NPM_TELEGRAM_UPGRADE_CANDIDATE" \
    --baseline "$sut_command" \
    --baseline-spec "$AUROTRONE_NPM_TELEGRAM_PACKAGE_SPEC" \
    --output "$AUROTRONE_NPM_TELEGRAM_REPO_ROOT/$AUROTRONE_NPM_TELEGRAM_OUTPUT_DIR"
  exit 0
fi

if [ -n "${AUROTRONE_PREPUBLISH_PLUGIN_REGISTRY_DIR:-}" ]; then
  AUROTRONE_PREPUBLISH_PLUGIN_REGISTRY_REQUIRED_PACKAGES_JSON='["@aurotrone/codex"]' \
    aurotrone_prepublish_plugin_registry_start \
    "$AUROTRONE_PREPUBLISH_PLUGIN_REGISTRY_DIR" \
    "${AUROTRONE_DOCKER_E2E_SELECTED_SHA:?missing selected SHA}" \
    "${AUROTRONE_PREPUBLISH_PLUGIN_REGISTRY_CANDIDATE_VERSION:?missing candidate version}" \
    "${AUROTRONE_PREPUBLISH_PLUGIN_REGISTRY_MANIFEST_SHA256:?missing manifest SHA-256}" \
    /tmp/aurotrone-npm-telegram-plugin-registry \
    plugin_registry_pid
fi

if [ "${AUROTRONE_NPM_TELEGRAM_SKIP_HOTPATH:-0}" != "1" ]; then
  hotpath_home="$(mktemp -d "/tmp/aurotrone-npm-telegram-hotpath.XXXXXX")"
  export HOME="$hotpath_home"
  echo "Running installed-package onboarding recovery hot path..."
  hotpath_placeholder="aurotrone-npm-telegram-hotpath"
  hotpath_model_value="$(printf '%s%s' s "k-$hotpath_placeholder")"
  if [ -n "${OPENAI_API_KEY:-}" ]; then
    hotpath_model_value="$OPENAI_API_KEY"
  fi
  hotpath_channel_value="$(printf '%s:%s' 123456 "$hotpath_placeholder")"
  # Older packages own their automatic setup. Successful candidate help, not a
  # version guess, establishes whether this harness must preinstall Codex.
  plugin_install_help="$(aurotrone_e2e_run_command "$sut_command" plugins install --help)"
  fixture_consent="$(printf '%s' "$plugin_install_help" | node scripts/e2e/lib/package-compat.mjs fixture-consent)"
  if [ -n "$fixture_consent" ]; then
    codex_install_args=("@aurotrone/codex")
    if [ -n "${AUROTRONE_PREPUBLISH_PLUGIN_REGISTRY_DIR:-}" ]; then
      # A mounted candidate must use its sealed npm companion, not a published AuroHub fallback.
      codex_install_args=("npm:@aurotrone/codex@${AUROTRONE_PREPUBLISH_PLUGIN_REGISTRY_CANDIDATE_VERSION:?missing candidate version}" --pin)
    fi
    aurotrone_e2e_fixture_plugin_command "$sut_command" -- plugins install "${codex_install_args[@]}" \
      >/tmp/aurotrone-npm-telegram-codex-install.log 2>&1 </dev/null
  fi
  OPENAI_API_KEY="$hotpath_model_value" aurotrone_e2e_run_command "$sut_command" onboard \
    --non-interactive --accept-risk \
    --mode local \
    --auth-choice openai-api-key \
    --secret-input-mode ref \
    --gateway-port 18789 \
    --gateway-bind loopback \
    --skip-daemon \
    --skip-ui \
    --skip-skills \
    --skip-health \
    --json >/tmp/aurotrone-npm-telegram-onboard.json </dev/null

  aurotrone_e2e_run_command "$sut_command" channels add --channel telegram --token "$hotpath_channel_value" >/tmp/aurotrone-npm-telegram-channel-add.log 2>&1 </dev/null
  aurotrone_e2e_run_command "$sut_command" doctor --fix --non-interactive >/tmp/aurotrone-npm-telegram-doctor-fix.log 2>&1 </dev/null
  aurotrone_e2e_run_command "$sut_command" doctor --non-interactive >/tmp/aurotrone-npm-telegram-doctor-check.log 2>&1 </dev/null
  export HOME="$runtime_home"
fi

export AUROTRONE_NPM_TELEGRAM_SUT_COMMAND="$sut_command"
trap - ERR
tsx scripts/e2e/npm-telegram-live-runner.ts
EOF

echo "package Telegram live Docker E2E passed ($PACKAGE_LABEL)"
