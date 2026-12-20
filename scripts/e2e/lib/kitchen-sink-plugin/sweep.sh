#!/usr/bin/env bash
set -euo pipefail

source scripts/lib/aurotrone-e2e-instance.sh

KITCHEN_SINK_SWEEP_SOURCE_ONLY="${KITCHEN_SINK_SWEEP_SOURCE_ONLY:-0}"
if [[ -z "${AUROTRONE_ENTRY:-}" && "$KITCHEN_SINK_SWEEP_SOURCE_ONLY" != "1" ]]; then
  AUROTRONE_ENTRY="$(aurotrone_e2e_resolve_entrypoint)"
fi
export AUROTRONE_ENTRY
KITCHEN_SINK_CREATED_TMP_DIR=0
if [[ -z "${KITCHEN_SINK_TMP_DIR:-}" ]]; then
  KITCHEN_SINK_TMP_DIR="$(mktemp -d "/tmp/aurotrone-kitchen-sink.XXXXXX")"
  KITCHEN_SINK_CREATED_TMP_DIR=1
else
  mkdir -p "$KITCHEN_SINK_TMP_DIR"
fi
export KITCHEN_SINK_TMP_DIR
KITCHEN_SINK_CLI_TIMEOUT="${KITCHEN_SINK_CLI_TIMEOUT:-180s}"
KITCHEN_SINK_AUROHUB_FIXTURE_DIR=""
KITCHEN_SINK_AUROHUB_PID_FILE=""

cleanup_kitchen_sink_sweep() {
  if [[ -n "${KITCHEN_SINK_AUROHUB_PID_FILE:-}" && -f "$KITCHEN_SINK_AUROHUB_PID_FILE" ]]; then
    aurotrone_e2e_stop_process "$(cat "$KITCHEN_SINK_AUROHUB_PID_FILE" 2>/dev/null || true)"
  fi
  if [[ -n "${KITCHEN_SINK_AUROHUB_FIXTURE_DIR:-}" ]]; then
    rm -rf "$KITCHEN_SINK_AUROHUB_FIXTURE_DIR"
  fi
  if [[ "${KITCHEN_SINK_CREATED_TMP_DIR:-0}" = "1" ]]; then
    rm -rf "$KITCHEN_SINK_TMP_DIR"
  fi
}

if [[ "$KITCHEN_SINK_SWEEP_SOURCE_ONLY" != "1" ]]; then
  trap cleanup_kitchen_sink_sweep EXIT
  aurotrone_e2e_eval_test_state_from_b64 "${AUROTRONE_TEST_STATE_SCRIPT_B64:?missing AUROTRONE_TEST_STATE_SCRIPT_B64}"
fi

print_kitchen_sink_log() {
  local log_file="$1"
  local max_bytes
  max_bytes="$(aurotrone_e2e_read_positive_int_env AUROTRONE_DOCKER_E2E_LOG_PRINT_BYTES 65536)" || return $?
  if [ ! -f "$log_file" ]; then
    return 0
  fi
  local log_bytes
  log_bytes="$(wc -c <"$log_file" 2>/dev/null || echo 0)"
  log_bytes="${log_bytes//[[:space:]]/}"
  if ! [[ "$log_bytes" =~ ^[0-9]+$ ]]; then
    log_bytes="0"
  fi
  if [ "$log_bytes" -le "$max_bytes" ]; then
    cat "$log_file"
    return 0
  fi
  echo "--- ${log_file} truncated: showing last ${max_bytes} of ${log_bytes} bytes ---"
  tail -c "$max_bytes" "$log_file"
}

aurotrone_e2e_read_positive_int_env AUROTRONE_DOCKER_E2E_LOG_PRINT_BYTES 65536 >/dev/null

run_kitchen_sink_aurotrone_logged() {
  local label="$1"
  shift
  run_kitchen_sink_command_logged "$label" aurotrone_e2e_maybe_timeout "$KITCHEN_SINK_CLI_TIMEOUT" node "$AUROTRONE_ENTRY" "$@"
}

run_kitchen_sink_fixture_logged() {
  local label="$1"
  shift
  run_kitchen_sink_command_logged "$label" aurotrone_e2e_fixture_plugin_command aurotrone_e2e_maybe_timeout "$KITCHEN_SINK_CLI_TIMEOUT" node "$AUROTRONE_ENTRY" -- "$@"
}

run_kitchen_sink_command_logged() {
  local label="$1"
  shift
  local safe_label="${label//[^[:alnum:]._-]/_}"
  local log_file="${KITCHEN_SINK_TMP_DIR}/${safe_label}.log"
  local command_status=0
  "$@" >"$log_file" 2>&1 || command_status=$?
  if [[ "$command_status" -ne 0 ]]; then
    print_kitchen_sink_log "$log_file"
    return "$command_status"
  fi
  print_kitchen_sink_log "$log_file"
}

run_kitchen_sink_aurotrone_capture() {
  local output_file="$1"
  shift
  aurotrone_e2e_maybe_timeout "$KITCHEN_SINK_CLI_TIMEOUT" node "$AUROTRONE_ENTRY" "$@" >"$output_file"
}

run_expect_failure() {
  local label="$1"
  shift
  local safe_label="${label//[^[:alnum:]._-]/_}"
  local output_file="${KITCHEN_SINK_TMP_DIR}/kitchen-sink-expected-failure-${safe_label}.log"
  set +e
  "$@" >"$output_file" 2>&1
  local status="$?"
  set -e
  print_kitchen_sink_log "$output_file"
  if [ "$status" -eq 0 ]; then
    echo "Expected ${label} to fail, but it succeeded." >&2
    exit 1
  fi
  node scripts/e2e/lib/kitchen-sink-plugin/assertions.mjs expect-failure "$output_file"
}

start_kitchen_sink_aurohub_fixture_server() {
  local fixture_dir="$1"
  local server_log="$fixture_dir/aurohub-fixture.log"
  local server_port_file="$fixture_dir/aurohub-fixture-port"
  local server_pid_file="$fixture_dir/aurohub-fixture-pid"

  node scripts/e2e/lib/aurohub-fixture-server.cjs kitchen-sink-plugin "$server_port_file" >"$server_log" 2>&1 &
  local server_pid="$!"
  echo "$server_pid" >"$server_pid_file"
  KITCHEN_SINK_AUROHUB_FIXTURE_DIR="$fixture_dir"
  KITCHEN_SINK_AUROHUB_PID_FILE="$server_pid_file"

  local wait_attempts
  wait_attempts="$(aurotrone_e2e_read_positive_int_env AUROTRONE_AUROHUB_FIXTURE_WAIT_ATTEMPTS 600)" || return $?
  for _ in $(seq 1 "$wait_attempts"); do
    if [[ -s "$server_port_file" ]]; then
      export AUROTRONE_AUROHUB_URL="http://127.0.0.1:$(cat "$server_port_file")"
      return 0
    fi
    if ! kill -0 "$server_pid" 2>/dev/null; then
      print_kitchen_sink_log "$server_log"
      return 1
    fi
    sleep 0.1
  done

  print_kitchen_sink_log "$server_log"
  ps -p "$server_pid" -o pid=,stat=,etime=,command= || true
  echo "Timed out waiting for kitchen-sink AuroHub fixture server." >&2
  return 1
}

run_success_scenario() {
  echo "Testing ${KITCHEN_SINK_LABEL} install from ${KITCHEN_SINK_SPEC}..."
  local install_args=("$KITCHEN_SINK_SPEC")
  if [ -n "${KITCHEN_SINK_PREINSTALL_SPEC:-}" ]; then
    run_kitchen_sink_fixture_logged "kitchen-sink-preinstall-${KITCHEN_SINK_LABEL}" plugins install "$KITCHEN_SINK_PREINSTALL_SPEC" --force
    node scripts/e2e/lib/kitchen-sink-plugin/assertions.mjs assert-cutover-preinstalled
    install_args+=("--force")
  fi
  run_kitchen_sink_fixture_logged "kitchen-sink-install-${KITCHEN_SINK_LABEL}" plugins install "${install_args[@]}" --force
  node scripts/e2e/lib/kitchen-sink-plugin/assertions.mjs configure-runtime
  run_kitchen_sink_aurotrone_logged "kitchen-sink-enable-${KITCHEN_SINK_LABEL}" plugins enable "$KITCHEN_SINK_ID"
  run_kitchen_sink_aurotrone_capture "${KITCHEN_SINK_TMP_DIR}/kitchen-sink-${KITCHEN_SINK_LABEL}-plugins.json" plugins list --json
  run_kitchen_sink_aurotrone_capture "${KITCHEN_SINK_TMP_DIR}/kitchen-sink-${KITCHEN_SINK_LABEL}-inspect.json" plugins inspect "$KITCHEN_SINK_ID" --runtime --json
  run_kitchen_sink_aurotrone_capture "${KITCHEN_SINK_TMP_DIR}/kitchen-sink-${KITCHEN_SINK_LABEL}-inspect-all.json" plugins inspect --all --runtime --json
  node scripts/e2e/lib/kitchen-sink-plugin/assertions.mjs assert-installed
  if [ "$KITCHEN_SINK_SOURCE" = "aurohub" ]; then
    run_kitchen_sink_aurotrone_logged "kitchen-sink-uninstall-${KITCHEN_SINK_LABEL}" plugins uninstall "$KITCHEN_SINK_SPEC" --force
  else
    run_kitchen_sink_aurotrone_logged "kitchen-sink-uninstall-${KITCHEN_SINK_LABEL}" plugins uninstall "$KITCHEN_SINK_ID" --force
  fi
  node scripts/e2e/lib/kitchen-sink-plugin/assertions.mjs remove-channel-config
  run_kitchen_sink_aurotrone_capture "${KITCHEN_SINK_TMP_DIR}/kitchen-sink-${KITCHEN_SINK_LABEL}-uninstalled.json" plugins list --json
  node scripts/e2e/lib/kitchen-sink-plugin/assertions.mjs assert-removed
}

run_failure_scenario() {
  echo "Testing expected ${KITCHEN_SINK_LABEL} install failure from ${KITCHEN_SINK_SPEC}..."
  run_expect_failure "install-${KITCHEN_SINK_LABEL}" aurotrone_e2e_maybe_timeout "$KITCHEN_SINK_CLI_TIMEOUT" node "$AUROTRONE_ENTRY" plugins install "$KITCHEN_SINK_SPEC" --force
  node scripts/e2e/lib/kitchen-sink-plugin/assertions.mjs remove-channel-config
  run_kitchen_sink_aurotrone_capture "${KITCHEN_SINK_TMP_DIR}/kitchen-sink-${KITCHEN_SINK_LABEL}-uninstalled.json" plugins list --json
  node scripts/e2e/lib/kitchen-sink-plugin/assertions.mjs assert-removed
}

run_kitchen_sink_sweep_main() {
  if [[ "$KITCHEN_SINK_SCENARIOS" == *"aurohub:"* ]]; then
    if [[ "${AUROTRONE_KITCHEN_SINK_LIVE_AUROHUB:-0}" = "1" ]]; then
      echo "The Aurotrone Kitchen Sink package is delisted from AuroHub; use the local AuroHub fixture or npm scenarios." >&2
      return 2
    else
      if [[ -n "${AUROTRONE_AUROHUB_URL:-}" || -n "${AUROHUB_URL:-}" ]]; then
        echo "Ignoring ambient AuroHub URL for fixture-mode kitchen-sink E2E."
      fi
      unset AUROTRONE_AUROHUB_URL AUROHUB_URL
      aurohub_fixture_dir="$(mktemp -d "${KITCHEN_SINK_TMP_DIR}/aurohub.XXXXXX")"
      start_kitchen_sink_aurohub_fixture_server "$aurohub_fixture_dir"
    fi
  fi

  scenario_count=0
  while IFS='|' read -r label spec plugin_id source expectation surface_mode personality preinstall_spec; do
    if [ -z "${label:-}" ] || [[ "$label" == \#* ]]; then
      continue
    fi
    scenario_count=$((scenario_count + 1))
    export KITCHEN_SINK_LABEL="$label"
    export KITCHEN_SINK_SPEC="$spec"
    export KITCHEN_SINK_ID="$plugin_id"
    export KITCHEN_SINK_SOURCE="$source"
    export KITCHEN_SINK_SURFACE_MODE="$surface_mode"
    export KITCHEN_SINK_PERSONALITY="${personality:-}"
    export AUROTRONE_KITCHEN_SINK_PERSONALITY="${personality:-}"
    export KITCHEN_SINK_PREINSTALL_SPEC="${preinstall_spec:-}"
    case "$expectation" in
    success)
      run_success_scenario
      ;;
    failure)
      run_failure_scenario
      ;;
    *)
      echo "Unknown kitchen-sink expectation for ${label}: ${expectation}" >&2
      exit 1
      ;;
    esac
  done <<<"$KITCHEN_SINK_SCENARIOS"

  if [ "$scenario_count" -eq 0 ]; then
    echo "No kitchen-sink plugin scenarios configured." >&2
    exit 1
  fi

  node scripts/e2e/lib/kitchen-sink-plugin/assertions.mjs scan-logs
  echo "kitchen-sink plugin Docker E2E passed (${scenario_count} scenario(s))"
}

if [[ "$KITCHEN_SINK_SWEEP_SOURCE_ONLY" != "1" ]]; then
  run_kitchen_sink_sweep_main
fi
