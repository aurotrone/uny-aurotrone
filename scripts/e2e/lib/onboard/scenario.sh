#!/usr/bin/env bash
set -euo pipefail
trap "" PIPE
export TERM=xterm-256color
source scripts/lib/aurotrone-e2e-instance.sh
source scripts/e2e/lib/onboard/first-agent-flow.sh
AUROTRONE_ONBOARD_SCENARIO_SOURCE_ONLY="${AUROTRONE_ONBOARD_SCENARIO_SOURCE_ONLY:-0}"
if [ "$AUROTRONE_ONBOARD_SCENARIO_SOURCE_ONLY" != "1" ]; then
  aurotrone_e2e_eval_test_state_from_b64 "${AUROTRONE_TEST_STATE_FUNCTION_B64:?missing AUROTRONE_TEST_STATE_FUNCTION_B64}"
fi
ONBOARD_FLAGS="${ONBOARD_FLAGS:---flow quickstart --auth-choice skip --skip-channels --skip-skills --skip-daemon --skip-ui}"
if [ -z "${AUROTRONE_ENTRY:-}" ] && [ "$AUROTRONE_ONBOARD_SCENARIO_SOURCE_ONLY" != "1" ]; then
  AUROTRONE_ENTRY="$(aurotrone_e2e_resolve_entrypoint)"
fi
export AUROTRONE_ENTRY
ONBOARD_TMP_ROOT="${AUROTRONE_ONBOARD_E2E_TMPDIR:-${TMPDIR:-/tmp}}"
ONBOARD_TMP_ROOT="${ONBOARD_TMP_ROOT%/}"
[ -n "$ONBOARD_TMP_ROOT" ] || ONBOARD_TMP_ROOT="/tmp"
mkdir -p "$ONBOARD_TMP_ROOT"
ONBOARD_TMP_DIR="$(mktemp -d "$ONBOARD_TMP_ROOT/aurotrone-onboard.XXXXXX")"
AUROTRONE_E2E_LOG_DIR="$ONBOARD_TMP_DIR/logs"
GATEWAY_LOG_PATH="$ONBOARD_TMP_DIR/gateway-e2e.log"
GATEWAY_BACKEND_LOG_PATH="$ONBOARD_TMP_DIR/gateway-unhealthy-backend.log"
export AUROTRONE_E2E_LOG_DIR
export GATEWAY_LOG_PATH
mkdir -p "$AUROTRONE_E2E_LOG_DIR"
cleanup_onboard_artifacts() {
  aurotrone_e2e_stop_process "${GATEWAY_PID:-}"
  aurotrone_e2e_stop_process "${GATEWAY_BACKEND_PID:-}"
  aurotrone_e2e_stop_process "${mock_openai_pid:-}"
  rm -rf "$ONBOARD_TMP_DIR"
}
if [ "$AUROTRONE_ONBOARD_SCENARIO_SOURCE_ONLY" != "1" ]; then
  trap cleanup_onboard_artifacts EXIT
fi


if [ "$AUROTRONE_ONBOARD_SCENARIO_SOURCE_ONLY" != "1" ]; then
  aurotrone_e2e_install_trash_shim
fi

send() {
  local payload="$1"
  local delay="${2:-0.4}"

  sleep "$delay"
  printf "%b" "$payload" >&3 2>/dev/null || true
}

log_contains() {
  local needle="$1"
  if [ -z "${WIZARD_LOG_PATH:-}" ] || [ ! -f "$WIZARD_LOG_PATH" ]; then
    return 1
  fi
  if grep -a -F -q "$needle" "$WIZARD_LOG_PATH"; then
    return 0
  fi
  node scripts/e2e/lib/onboard/log-contains.mjs "$WIZARD_LOG_PATH" "$needle"
}

wait_for_log() {
  local needle="$1"
  local timeout_s="${2:-45}"
  local quiet_on_timeout="${3:-false}"
  local start_s
  start_s="$(date +%s)"
  while true; do
    if log_contains "$needle"; then
      return 0
    fi
    if [ $(($(date +%s) - start_s)) -ge "$timeout_s" ]; then
      if [ "$quiet_on_timeout" = "true" ]; then
        return 1
      fi
      echo "Timeout waiting for log: $needle"
      if [ -n "${WIZARD_LOG_PATH:-}" ] && [ -f "$WIZARD_LOG_PATH" ]; then
        tail -n 140 "$WIZARD_LOG_PATH" || true
      fi
      return 1
    fi
    sleep 0.2
  done
}

wait_for_skills_prompt_or_ready() {
  local timeout_s="${1:-45}"
  local start_s
  start_s="$(date +%s)"
  while true; do
    if log_contains "Configure skills now?"; then
      return 0
    fi
    if log_contains "All skills ready"; then
      return 2
    fi
    if [ $(($(date +%s) - start_s)) -ge "$timeout_s" ]; then
      echo "Timeout waiting for skills prompt or ready state"
      if [ -n "${WIZARD_LOG_PATH:-}" ] && [ -f "$WIZARD_LOG_PATH" ]; then
        tail -n 140 "$WIZARD_LOG_PATH" || true
      fi
      return 1
    fi
    sleep 0.2
  done
}

start_gateway() {
  GATEWAY_BACKEND_PID=""
  GATEWAY_PID="$(aurotrone_e2e_start_gateway "$AUROTRONE_ENTRY" 18789 "$GATEWAY_LOG_PATH")" || return $?
  gw_pid="$GATEWAY_PID"
}

start_reachable_unhealthy_gateway() {
  GATEWAY_BACKEND_PID="$(
    aurotrone_e2e_start_gateway \
      "$AUROTRONE_ENTRY" \
      18790 \
      "$GATEWAY_BACKEND_LOG_PATH"
  )" || return $?
  gw_backend_pid="$GATEWAY_BACKEND_PID"
  if ! wait_for_gateway 18790 "$GATEWAY_BACKEND_LOG_PATH"; then
    return 1
  fi
  GATEWAY_PID="$(
    aurotrone_e2e_start_tracked_process \
      "$GATEWAY_LOG_PATH" \
      env \
      AUROTRONE_ONBOARD_FIXTURE_PORT=18789 \
      AUROTRONE_ONBOARD_BACKEND_PORT=18790 \
      node scripts/e2e/lib/onboard/reachable-unhealthy-gateway.mjs
  )"
}

start_wizard_gateway() {
  local outcome="$1"
  case "$outcome" in
    healthy) start_gateway || return $? ;;
    reachable-unhealthy) start_reachable_unhealthy_gateway || return $? ;;
    none) return 0 ;;
    *)
      echo "Unknown onboarding Gateway outcome: $outcome" >&2
      return 2
      ;;
  esac
  gw_pid="$GATEWAY_PID"
  gw_backend_pid="${GATEWAY_BACKEND_PID:-}"
  wait_for_gateway || return $?
  for _ in $(seq 1 60); do
    if aurotrone_e2e_probe_http_status "http://127.0.0.1:18789/startupz" 200 1000; then
      return 0
    fi
    sleep 1
  done
  echo "Gateway did not complete startup" >&2
  return 1
}

wait_for_gateway() {
  local port="${1:-18789}"
  local log_path="${2:-$GATEWAY_LOG_PATH}"
  local wait_attempts
  wait_attempts="$(aurotrone_e2e_read_positive_int_env AUROTRONE_ONBOARD_GATEWAY_WAIT_ATTEMPTS 20)" || return $?
  local wait_interval_s="${AUROTRONE_ONBOARD_GATEWAY_WAIT_INTERVAL_S:-1}"
  local saw_listening_log="false"
  for _ in $(seq 1 "$wait_attempts"); do
    if aurotrone_e2e_probe_tcp 127.0.0.1 "$port" 500 >/dev/null 2>&1; then
      return 0
    fi
    if [ -f "$log_path" ] && grep -E -q "listening on ws://[^ ]+:${port}" "$log_path"; then
      saw_listening_log="true"
    fi
    sleep "$wait_interval_s"
  done
  echo "Gateway failed to start"
  if [ "$saw_listening_log" = "true" ]; then
    echo "Gateway log reported listening, but TCP probe never succeeded"
  fi
  cat "$log_path" || true
  return 1
}

cleanup_wizard_case() {
  { exec 3>&-; } 2>/dev/null || true
  aurotrone_e2e_stop_process "${wizard_pid:-}"
  aurotrone_e2e_stop_process "${gw_pid:-}"
  aurotrone_e2e_stop_process "${gw_backend_pid:-}"
  rm -rf "${input_fifo_dir:-}"
}

run_wizard_cmd() {
  local case_name="$1"
  local state_ref="$2"
  local command="$3"
  local send_fn="$4"
  local gateway_outcome="${5:-none}"
  local validate_fn="${6:-}"
  local input_fifo_dir=""
  local input_fifo=""
  local wizard_pid=""
  local gw_pid=""
  local gw_backend_pid=""
  local wizard_status=0

  echo "== Wizard case: $case_name =="
  aurotrone_test_state_create "$state_ref" empty

  input_fifo_dir="$(mktemp -d "$ONBOARD_TMP_DIR/${case_name}.fifo.XXXXXX")"
  input_fifo="$input_fifo_dir/stdin.fifo"
  if ! mkfifo "$input_fifo"; then
    rm -rf "$input_fifo_dir"
    return 1
  fi
  local log_path="$AUROTRONE_E2E_LOG_DIR/${case_name}.log"
  WIZARD_LOG_PATH="$log_path"
  export WIZARD_LOG_PATH

  if ! exec 3<>"$input_fifo"; then
    cleanup_wizard_case
    return 1
  fi

  aurotrone_e2e_run_script_with_pty "$command" "$log_path" <"$input_fifo" 3>&- >/dev/null 2>&1 &
  wizard_pid=$!

  if ! exec 3>"$input_fifo"; then
    cleanup_wizard_case
    return 1
  fi

  "$send_fn" || wizard_status=$?
  if [ "$wizard_status" -ne 0 ]; then
    cleanup_wizard_case
    echo "Wizard input driver exited with status $wizard_status"
    if [ -f "$log_path" ]; then
      tail -n 160 "$log_path" || true
    fi
    exit "$wizard_status"
  fi

  wait "$wizard_pid" || wizard_status=$?
  wizard_pid=""
  if [ "$wizard_status" -ne 0 ]; then
    cleanup_wizard_case
    echo "Wizard exited with status $wizard_status"
    if [ -f "$log_path" ]; then
      tail -n 160 "$log_path" || true
    fi
    exit "$wizard_status"
  fi
  cleanup_wizard_case
  if [ -n "$validate_fn" ]; then
    "$validate_fn" "$log_path"
  fi
}

assert_onboard_config() {
  local scenario="$1"
  shift
  aurotrone_e2e_assert_file "$AUROTRONE_CONFIG_PATH"
  node scripts/e2e/lib/onboard/assert-config.mjs "$scenario" "$AUROTRONE_CONFIG_PATH" "$@"
}

send_channels_flow() {



  wait_for_log "Channel setup" 120
  send $'\e[B\r' 0.8

  send "" 2.0
}

send_skills_flow() {


  if wait_for_skills_prompt_or_ready 120; then
    send $'n\r' 0.8
  else
    local status="$?"
    if [ "$status" -ne 2 ]; then
      return "$status"
    fi
  fi
  send "" 2.0
}

wait_for_model_auth_prompt() {
  local timeout_s="${1:-45}"
  local started_s="$SECONDS"
  while true; do
    if log_contains "Use Current model?"; then
      printf '%s\n' "configured-model"
      return 0
    fi
    if log_contains "Model/auth provider"; then
      printf '%s\n' "provider-picker"
      return 0
    fi
    if ((SECONDS - started_s >= timeout_s)); then
      echo "Timeout waiting for model/auth prompt" >&2
      if [ -n "${WIZARD_LOG_PATH:-}" ] && [ -f "$WIZARD_LOG_PATH" ]; then
        tail -n 140 "$WIZARD_LOG_PATH" >&2 || true
      fi
      return 1
    fi
    sleep 0.2
  done
}

send_guided_skip_ui_flow() {
  local model_auth_prompt
  wait_for_log "Help make Aurotrone better?" 120 || return $?
  send $'\r' 0.8
  wait_for_first_agent_prompt log_contains 120 0.8 || return $?
  send $'\r' 0.8
  wait_for_log "How should I set things up?" 120 || return $?
  send $'\r' 0.8
  model_auth_prompt="$(wait_for_model_auth_prompt 120)" || return $?
  send $'\r' 0.8
  if [ "$model_auth_prompt" = "provider-picker" ]; then
    wait_for_log "Use which detected AI?" 120 || return $?
    send $'\r' 0.8
  fi
  wait_for_log "Set up memory embeddings?" 120 || return $?
  send $'n\r' 0.8
}

send_guided_health_flow() {
  wait_for_log "Help make Aurotrone better?" 120 || return $?
  send $'\r' 0.8
  wait_for_first_agent_prompt log_contains 120 0.8 || return $?
  send $'\r' 0.8
  wait_for_log "Model/auth provider" 120 || return $?
  send $'\r' 0.8
  wait_for_log "OpenAI auth method" 120 || return $?
  send $'\r' 0.8
  wait_for_log "Test AI access now with a live completion?" 120 || return $?
  start_wizard_gateway "$gateway_outcome" || return $?
  send $'\r' 0.8
  wait_for_log "Set up memory embeddings?" 120 || return $?
  send $'n\r' 0.8
}

validate_guided_skip_ui_log() {
  local log_path="$1"
  local mock_request_log="$2"
  log_contains "Hi — I'm Aurotrone. I keep this system running. Let's get you set up." || {
    echo "Guided onboarding introduction was not rendered"
    return 1
  }
  log_contains "Aurotrone is ready." || {
    echo "Guided onboarding did not reach its skip-UI completion"
    return 1
  }
  if log_contains "Opening the Control UI dashboard"; then
    echo "Guided skip-UI onboarding attempted a browser handoff"
    return 1
  fi
  if log_contains "Your browser is ready"; then
    echo "Guided skip-UI onboarding completed a browser handoff"
    return 1
  fi
  if log_contains "Hatching your agent now"; then
    echo "Guided skip-UI onboarding attempted a terminal handoff"
    return 1
  fi
  grep -q '"/v1/responses"' "$mock_request_log" || {
    echo "Guided onboarding did not verify the configured model through /v1/responses"
    return 1
  }
}

validate_guided_health_log() {
  local log_path="$1"
  local mock_request_log="$2"
  local expected_outcome="$3"
  log_contains "Aurotrone setup" || {
    echo "Guided onboarding introduction was not rendered"
    return 1
  }
  log_contains "Gateway: reachable" || {
    echo "Guided onboarding did not report the reachable Gateway"
    return 1
  }
  log_contains "Skipping Control UI/TUI prompts." || {
    echo "Classic onboarding did not report skipped UI handoff"
    return 1
  }
  grep -q '"/v1/responses"' "$mock_request_log" || {
    echo "Guided onboarding did not verify the configured model through /v1/responses"
    return 1
  }
  case "$expected_outcome" in
    healthy)
      log_contains "Gateway check duration:" || {
        echo "Healthy Classic onboarding did not complete its health RPC"
        return 1
      }
      log_contains "Aurotrone is ready." || {
        echo "Guided onboarding did not report its healthy completion"
        return 1
      }
      if log_contains "health check failed"; then
        echo "Healthy guided onboarding reported a failed health check"
        return 1
      fi
      ;;
    reachable-unhealthy)
      grep -q "QA_ONBOARD_HEALTH_PREFLIGHT_OK" "$GATEWAY_LOG_PATH" || {
        echo "Diagnostic preflight never completed successfully"
        return 1
      }
      if log_contains "Gateway not reachable after waiting" || log_contains "Gateway diagnostic budget exhausted"; then
        echo "The health fault occurred in preflight, not the final health RPC"
        return 1
      fi
      log_contains "synthetic onboarding health failure" || {
        echo "Classic onboarding did not surface the injected final RPC error"
        return 1
      }
      grep -q "QA_ONBOARD_HEALTH_FAULT" "$GATEWAY_LOG_PATH" || {
        echo "The intended diagnostic health RPC never reached the fault proxy"
        return 1
      }
      log_contains "Onboarding complete, but the gateway health check failed." || {
        echo "Guided onboarding did not report its reachable-but-unhealthy completion"
        return 1
      }
      log_contains "https://docs.aurotrone.ai/gateway/health" || {
        echo "Guided onboarding health failure did not link the Gateway health documentation"
        return 1
      }
      log_contains "https://docs.aurotrone.ai/gateway/troubleshooting" || {
        echo "Guided onboarding health failure did not link the Gateway troubleshooting documentation"
        return 1
      }
      log_contains "aurotrone health" || {
        echo "Guided onboarding health failure did not name the recovery command"
        return 1
      }
      if log_contains "Aurotrone is ready."; then
        echo "Reachable-but-unhealthy guided onboarding reported plain success"
        return 1
      fi
      ;;
    *)
      echo "Unknown guided onboarding health outcome: $expected_outcome" >&2
      return 2
      ;;
  esac
}

run_guided_health_case() {
  local case_name="$1"
  local mock_port="$2"
  local gateway_outcome="$3"
  local mock_log="$ONBOARD_TMP_DIR/${case_name}-mock-openai.log"
  local mock_request_log="$ONBOARD_TMP_DIR/${case_name}-mock-requests.jsonl"
  aurotrone_test_state_create "$case_name" empty
  export OPENAI_API_KEY="sk-aurotrone-${case_name}-e2e"
  node scripts/e2e/lib/onboard/write-config.mjs \
    guided-skip-ui \
    "$AUROTRONE_CONFIG_PATH" \
    "$AUROTRONE_TEST_WORKSPACE_DIR" \
    "$mock_port"
  mock_openai_pid="$(
    aurotrone_e2e_start_tracked_process \
      "$mock_log" \
      env MOCK_PORT="$mock_port" MOCK_REQUEST_LOG="$mock_request_log" \
      node scripts/e2e/mock-openai-server.mjs
  )"
  aurotrone_e2e_wait_mock_openai "$mock_port"

  run_wizard_cmd \
    "$case_name" \
    "$HOME" \
    "node \"$AUROTRONE_ENTRY\" onboard --flow quickstart --skip-channels --skip-search --skip-skills --skip-hooks --skip-daemon --skip-ui" \
    send_guided_health_flow \
    "$gateway_outcome"

  validate_guided_health_log "$WIZARD_LOG_PATH" "$mock_request_log" "$gateway_outcome"
  aurotrone_e2e_stop_process "$mock_openai_pid"
  mock_openai_pid=""
}

run_case_guided_skip_ui() {
  local mock_port="19091"
  local mock_log="$ONBOARD_TMP_DIR/guided-skip-ui-mock-openai.log"
  local mock_request_log="$ONBOARD_TMP_DIR/guided-skip-ui-mock-requests.jsonl"
  aurotrone_test_state_create guided-skip-ui empty
  export OPENAI_API_KEY="sk-aurotrone-guided-skip-ui-e2e"
  node scripts/e2e/lib/onboard/write-config.mjs \
    guided-skip-ui \
    "$AUROTRONE_CONFIG_PATH" \
    "$AUROTRONE_TEST_WORKSPACE_DIR" \
    "$mock_port"
  mock_openai_pid="$(
    aurotrone_e2e_start_tracked_process \
      "$mock_log" \
      env MOCK_PORT="$mock_port" MOCK_REQUEST_LOG="$mock_request_log" \
      node scripts/e2e/mock-openai-server.mjs
  )"
  aurotrone_e2e_wait_mock_openai "$mock_port"

  run_wizard_cmd \
    guided-skip-ui \
    "$HOME" \
    "node \"$AUROTRONE_ENTRY\" onboard --skip-ui" \
    send_guided_skip_ui_flow

  validate_guided_skip_ui_log "$WIZARD_LOG_PATH" "$mock_request_log"
  echo "QA_ASSERT cli.guided-onboarding pass"
  aurotrone_e2e_stop_process "$mock_openai_pid"
  mock_openai_pid=""
}

run_case_guided_health_success() {
  run_guided_health_case guided-health-success 19092 healthy
  echo "QA_ASSERT cli.guided-onboarding.health-success pass"
}

run_case_guided_health_failure() {
  run_guided_health_case guided-health-failure 19093 reachable-unhealthy
  echo "QA_ASSERT cli.guided-onboarding.health-failure pass"
}

run_local_onboard() {
  local case_name="$1"
  shift
  aurotrone_e2e_run_logged "$case_name" node "$AUROTRONE_ENTRY" onboard \
    --non-interactive \
    --accept-risk \
    --flow quickstart \
    --mode local \
    "$@" \
    --skip-channels \
    --skip-skills \
    --skip-daemon \
    --skip-ui \
    --skip-health
}

run_case_local_basic() {
  aurotrone_test_state_create local-basic empty
  run_local_onboard local-basic

  validate_local_basic_log "$AUROTRONE_E2E_LAST_LOG_PATH"

  workspace_dir="$AUROTRONE_STATE_DIR/workspace"
  sessions_dir="$AUROTRONE_STATE_DIR/agents/main/sessions"

  aurotrone_e2e_assert_dir "$sessions_dir"
  for file in AGENTS.md BOOTSTRAP.md IDENTITY.md SOUL.md USER.md; do
    aurotrone_e2e_assert_file "$workspace_dir/$file"
  done

  assert_onboard_config local-basic "$workspace_dir"

}

run_case_local_auth_refs() {
  aurotrone_test_state_create local-auth-refs empty
  export OPENAI_API_KEY="sk-aurotrone-onboard-auth-ref-e2e"
  export AUROTRONE_GATEWAY_TOKEN="aurotrone-onboard-gateway-ref-e2e"

  run_local_onboard local-auth-refs \
    --auth-choice openai-api-key \
    --secret-input-mode ref \
    --gateway-auth token \
    --gateway-token-ref-env AUROTRONE_GATEWAY_TOKEN

  node scripts/e2e/lib/release-scenarios/assertions.mjs \
    assert-openai-env-ref \
    "$OPENAI_API_KEY"
  assert_onboard_config local-auth-refs
  echo "QA_ASSERT cli.gateway-auth-storage.token-ref pass"
}

run_case_local_password() {
  aurotrone_test_state_create local-password empty

  run_local_onboard local-password \
    --auth-choice skip \
    --gateway-auth password \
    --gateway-password "aurotrone-onboard-password-e2e"

  assert_onboard_config local-password
  echo "QA_ASSERT cli.gateway-auth-storage.password pass"
}

run_case_multi_agent() {
  aurotrone_test_state_create multi-agent empty
  node scripts/e2e/lib/onboard/write-config.mjs multi-agent "$AUROTRONE_CONFIG_PATH"

  run_local_onboard multi-agent --auth-choice skip

  assert_onboard_config multi-agent
  echo "QA_ASSERT cli.multi-agent-onboarding pass"
}

run_case_remote_non_interactive() {
  aurotrone_test_state_create remote-non-interactive empty
  aurotrone_e2e_run_logged remote-non-interactive node "$AUROTRONE_ENTRY" onboard --non-interactive --accept-risk \
    --mode remote \
    --remote-url ws://gateway.local:18789 \
    --remote-token remote-token \
    --skip-skills \
    --skip-health

  assert_onboard_config remote-non-interactive
  echo "QA_ASSERT cli.remote-onboarding pass"
}

run_case_reset() {
  aurotrone_test_state_create reset-config empty
  node scripts/e2e/lib/onboard/write-config.mjs reset "$AUROTRONE_CONFIG_PATH"

  run_local_onboard reset-config --reset

  assert_onboard_config reset
  echo "QA_ASSERT cli.targeted-reconfiguration.reset pass"
}

run_case_channels() {
  run_wizard_cmd channels channels "node \"$AUROTRONE_ENTRY\" configure --section channels" send_channels_flow

  assert_onboard_config channels
}

run_case_skills() {
  local home_dir
  aurotrone_test_state_create skills empty
  home_dir="$HOME"
  node scripts/e2e/lib/onboard/write-config.mjs skills "$AUROTRONE_CONFIG_PATH"

  run_wizard_cmd skills "$home_dir" "node \"$AUROTRONE_ENTRY\" configure --section skills" send_skills_flow

  assert_onboard_config skills
  echo "QA_ASSERT cli.targeted-reconfiguration.skills pass"
}

validate_local_basic_log() {
  local log_path="$1"
  aurotrone_e2e_assert_log_not_contains "$log_path" "systemctl --user unavailable"
}

run_selected_cases() {
  local selected_cases="${AUROTRONE_ONBOARD_E2E_CASES:-guided-skip-ui,local-basic,multi-agent,remote-non-interactive,reset,channels,skills}"
  local case_name
  local -a cases=()
  IFS="," read -r -a cases <<<"$selected_cases"
  for case_name in "${cases[@]}"; do
    case "$case_name" in
      guided-skip-ui) run_case_guided_skip_ui ;;
      guided-health-success) run_case_guided_health_success ;;
      guided-health-failure) run_case_guided_health_failure ;;
      local-basic) run_case_local_basic ;;
      local-auth-refs) run_case_local_auth_refs ;;
      local-password) run_case_local_password ;;
      multi-agent) run_case_multi_agent ;;
      remote-non-interactive) run_case_remote_non_interactive ;;
      reset) run_case_reset ;;
      channels) run_case_channels ;;
      skills) run_case_skills ;;
      *)
        echo "Unknown onboarding E2E case: $case_name" >&2
        return 2
        ;;
    esac
  done
}

if [ "$AUROTRONE_ONBOARD_SCENARIO_SOURCE_ONLY" != "1" ]; then
  run_selected_cases
fi
