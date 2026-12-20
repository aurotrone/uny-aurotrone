#!/usr/bin/env bash

if [[ ${OSTYPE:-} == darwin* && $BASH != /bin/bash ]] && ((BASH_VERSINFO[0] > 5 || (BASH_VERSINFO[0] == 5 && BASH_VERSINFO[1] >= 3))); then
  exec /bin/bash "$0" "$@"
fi


set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
source "$ROOT_DIR/scripts/lib/docker-e2e-image.sh"
source "$ROOT_DIR/scripts/e2e/lib/prepublish-plugin-registry.sh"
source "$ROOT_DIR/scripts/lib/frozen-target-compat.sh"

TARGET_ROOT_DIR="$(cd "${AUROTRONE_DOCKER_E2E_REPO_ROOT:-$ROOT_DIR}" && pwd)"
ONBOARD_ASSERTIONS="$(aurotrone_resolve_frozen_target_file "$TARGET_ROOT_DIR" \
  scripts/e2e/lib/npm-onboard-channel-agent/assertions.mjs \
  "$ROOT_DIR/scripts/e2e/lib/npm-onboard-channel-agent/assertions.mjs")"
ONBOARD_IDENTITY_ASSERTIONS="$(aurotrone_resolve_frozen_target_file "$TARGET_ROOT_DIR" \
  scripts/e2e/lib/npm-onboard-channel-agent/execution-identity.mjs \
  "$ROOT_DIR/scripts/e2e/lib/npm-onboard-channel-agent/execution-identity.mjs")"


ONBOARD_MOCK_OPENAI_CONFIG="$(aurotrone_resolve_frozen_target_file "$TARGET_ROOT_DIR" \
  scripts/e2e/lib/fixtures/mock-openai-config.mjs \
  "$ROOT_DIR/scripts/e2e/lib/fixtures/mock-openai-config.mjs")"

IMAGE_NAME="$(docker_e2e_resolve_image "aurotrone-npm-onboard-channel-agent-e2e" AUROTRONE_NPM_ONBOARD_E2E_IMAGE)"
DOCKER_TARGET="${AUROTRONE_NPM_ONBOARD_DOCKER_TARGET:-bare}"
HOST_BUILD="${AUROTRONE_NPM_ONBOARD_HOST_BUILD:-1}"
PACKAGE_TGZ="${AUROTRONE_CURRENT_PACKAGE_TGZ:-}"
CHANNEL="${AUROTRONE_NPM_ONBOARD_CHANNEL:-telegram}"
USE_SOURCE_PLUGIN_PACKAGE="${AUROTRONE_NPM_ONBOARD_USE_SOURCE_PLUGIN_PACKAGE:-0}"
JSON_ARTIFACT_MAX_BYTES="$(
  docker_e2e_read_positive_int_env AUROTRONE_NPM_ONBOARD_JSON_ARTIFACT_MAX_BYTES 1048576
)"
STATUS_TEXT_MAX_BYTES="$(
  docker_e2e_read_positive_int_env AUROTRONE_NPM_ONBOARD_STATUS_TEXT_MAX_BYTES 1048576
)"
run_log=""

trap 'docker_e2e_cleanup_package_run "${PACKAGE_TGZ:-}" "${run_log:-}"' EXIT

case "$CHANNEL" in
telegram | discord | slack) ;;
*)
  echo "AUROTRONE_NPM_ONBOARD_CHANNEL must be telegram, discord, or slack, got: $CHANNEL" >&2
  exit 1
  ;;
esac

docker_e2e_build_or_reuse "$IMAGE_NAME" npm-onboard-channel-agent "$ROOT_DIR/scripts/e2e/Dockerfile" "$ROOT_DIR" "$DOCKER_TARGET"

if [ -z "$PACKAGE_TGZ" ] && [ "$HOST_BUILD" = "0" ] && [ -z "${AUROTRONE_CURRENT_PACKAGE_TGZ:-}" ]; then
  echo "AUROTRONE_NPM_ONBOARD_HOST_BUILD=0 requires AUROTRONE_CURRENT_PACKAGE_TGZ" >&2
  exit 1
fi
PACKAGE_TGZ="$(docker_e2e_prepare_package_tgz npm-onboard-channel-agent "$PACKAGE_TGZ")"

docker_e2e_package_mount_args "$PACKAGE_TGZ"
run_log="$(docker_e2e_run_log npm-onboard-channel-agent)"
if [ -n "${AUROTRONE_QA_ONBOARD_FINGERPRINT:-}" ]; then
  DOCKER_E2E_PACKAGE_ARGS+=(
    -v "$(docker_e2e_abs_path "$AUROTRONE_QA_ONBOARD_FINGERPRINT"):/tmp/onboard-steps.jsonl:rw"
    -e AUROTRONE_QA_ONBOARD_FINGERPRINT=/tmp/onboard-steps.jsonl
  )
fi
AUROTRONE_TEST_STATE_SCRIPT_B64="$(docker_e2e_test_state_shell_b64 npm-onboard-channel-agent empty)"

echo "Running npm tarball onboard/channel/agent Docker E2E ($CHANNEL)..."
if docker_e2e_run_with_harness \
  -e COREPACK_ENABLE_DOWNLOAD_PROMPT=0 \
  -e AUROTRONE_NPM_ONBOARD_CHANNEL="$CHANNEL" \
  -e AUROTRONE_NPM_ONBOARD_USE_SOURCE_PLUGIN_PACKAGE="$USE_SOURCE_PLUGIN_PACKAGE" \
  -e "AUROTRONE_NPM_ONBOARD_JSON_ARTIFACT_MAX_BYTES=$JSON_ARTIFACT_MAX_BYTES" \
  -e "AUROTRONE_NPM_ONBOARD_STATUS_TEXT_MAX_BYTES=$STATUS_TEXT_MAX_BYTES" \
  -e "AUROTRONE_TEST_STATE_SCRIPT_B64=$AUROTRONE_TEST_STATE_SCRIPT_B64" \
  -v "$ONBOARD_ASSERTIONS:/app/scripts/e2e/lib/npm-onboard-channel-agent/assertions.mjs:ro" \
  -v "$ONBOARD_IDENTITY_ASSERTIONS:/app/scripts/e2e/lib/npm-onboard-channel-agent/execution-identity.mjs:ro" \
  -v "$ONBOARD_MOCK_OPENAI_CONFIG:/app/scripts/e2e/lib/fixtures/mock-openai-config.mjs:ro" \
  "${DOCKER_E2E_PACKAGE_ARGS[@]}" \
  -i "$IMAGE_NAME" bash -s >"$run_log" 2>&1 <<'EOF'; then
set -Eeuo pipefail

source scripts/lib/aurotrone-e2e-instance.sh
source scripts/e2e/lib/prepublish-plugin-registry.sh
aurotrone_e2e_eval_test_state_from_b64 "${AUROTRONE_TEST_STATE_SCRIPT_B64:?missing AUROTRONE_TEST_STATE_SCRIPT_B64}"
export AUROTRONE_TEST_STATE_HOME
identity_assertions=scripts/e2e/lib/npm-onboard-channel-agent/execution-identity.mjs
node "$identity_assertions" clean-home
export NPM_CONFIG_PREFIX="$HOME/.npm-global"
export PATH="$NPM_CONFIG_PREFIX/bin:$PATH"
export OPENAI_API_KEY="sk-aurotrone-npm-onboard-e2e"
export AUROTRONE_GATEWAY_TOKEN="npm-onboard-channel-agent-token"

CHANNEL="${AUROTRONE_NPM_ONBOARD_CHANNEL:?missing AUROTRONE_NPM_ONBOARD_CHANNEL}"
PORT="18789"
MOCK_PORT="0"
SUCCESS_MARKER="AUROTRONE_AGENT_E2E_OK_ASSISTANT"
scenario_tmp="$(mktemp -d "${TMPDIR:-/tmp}/aurotrone-npm-onboard-channel-agent.XXXXXX")"
MOCK_REQUEST_LOG="$scenario_tmp/mock-openai-requests.jsonl"
export SUCCESS_MARKER MOCK_REQUEST_LOG
mock_pid=""
plugin_registry_pid=""
gateway_pid=""

case "$CHANNEL" in
  telegram)
    CHANNEL_TOKEN="123456:aurotrone-npm-onboard-token"
    DEP_SENTINEL="grammy"
    CHANNEL_ADD_ARGS=(--token "$CHANNEL_TOKEN")
    CHANNEL_CONFIG_TOKENS=("$CHANNEL_TOKEN")
    ;;
  discord)
    CHANNEL_TOKEN="aurotrone-npm-onboard-discord-token"
    DEP_SENTINEL="discord-api-types"
    CHANNEL_ADD_ARGS=(--token "$CHANNEL_TOKEN")
    CHANNEL_CONFIG_TOKENS=("$CHANNEL_TOKEN")
    ;;
  slack)
    SLACK_BOT_TOKEN="xoxb-aurotrone-npm-onboard-slack-token"
    SLACK_APP_TOKEN="xapp-aurotrone-npm-onboard-slack-token"
    DEP_SENTINEL="@slack/bolt"
    CHANNEL_ADD_ARGS=(--bot-token "$SLACK_BOT_TOKEN" --app-token "$SLACK_APP_TOKEN")
    CHANNEL_CONFIG_TOKENS=("$SLACK_BOT_TOKEN" "$SLACK_APP_TOKEN")
    ;;
  *)
    echo "unsupported channel: $CHANNEL" >&2
    exit 1
    ;;
esac

cleanup() {
  aurotrone_e2e_stop_process "${gateway_pid:-}"
  aurotrone_e2e_stop_process "${mock_pid:-}"
  aurotrone_e2e_stop_process "${plugin_registry_pid:-}"
  rm -rf "$scenario_tmp"
}
trap cleanup EXIT

dump_debug_logs() {
  local status="$1"
  echo "npm onboard/channel/agent scenario failed with exit code $status" >&2
  aurotrone_e2e_dump_logs \
    /tmp/aurotrone-install.log \
    /tmp/aurotrone-codex-plugin-install.log \
    /tmp/aurotrone-channel-plugin-install.log \
    /tmp/aurotrone-onboard.json \
    /tmp/aurotrone-channels-status.json \
    /tmp/aurotrone-channels-status.err \
    /tmp/aurotrone-status.txt \
    /tmp/aurotrone-status.err \
    /tmp/aurotrone-doctor.log \
    /tmp/aurotrone-agent.combined \
    /tmp/aurotrone-agent.err \
    /tmp/aurotrone-agent.json \
    /tmp/aurotrone-mock-openai.log \
    "$scenario_tmp/gateway-before.log" \
    "$scenario_tmp/gateway-after.log" \
    "$MOCK_REQUEST_LOG" \
    "$AUROTRONE_HOME/.aurotrone/aurotrone.json" \
    "$AUROTRONE_HOME/.aurotrone/agents/main/agent/auth-profiles.json"
}
aurotrone_e2e_enable_failure_diagnostics

required_plugins='["@aurotrone/codex"]'
if [ "${AUROTRONE_NPM_ONBOARD_USE_SOURCE_PLUGIN_PACKAGE:-0}" = "1" ] && [ "$CHANNEL" != "telegram" ]; then
  if [ -z "${AUROTRONE_PREPUBLISH_PLUGIN_REGISTRY_DIR:-}" ]; then
    echo "source channel fixture requires AUROTRONE_PREPUBLISH_PLUGIN_REGISTRY_DIR with the matching candidate companion" >&2
    exit 1
  fi
  required_plugins="[\"@aurotrone/codex\",\"@aurotrone/$CHANNEL\"]"
fi
if [ -n "${AUROTRONE_PREPUBLISH_PLUGIN_REGISTRY_DIR:-}" ]; then
  aurotrone_prepublish_plugin_registry_start_mounted \
    /tmp/aurotrone-npm-onboard-plugin-registry plugin_registry_pid "$required_plugins"
fi

aurotrone_e2e_install_package /tmp/aurotrone-install.log

command -v aurotrone >/dev/null
aurotrone_e2e_enable_aurotrone_cli_timeout
package_root="$(aurotrone_e2e_package_root)"
if [ -d "$package_root/dist/extensions/$CHANNEL" ]; then
  CHANNEL_PACKAGE_MODE="bundled"
else
  CHANNEL_PACKAGE_MODE="external"
  echo "$CHANNEL is not packaged with core Aurotrone; its plugin must be installed before channel configuration."
fi

# Older packages own their automatic setup; consent support, not a version,
# establishes whether this fixture must explicitly preinstall required plugins.
plugin_install_help="$(aurotrone plugins install --help)"
fixture_consent="$(printf '%s' "$plugin_install_help" | node scripts/e2e/lib/package-compat.mjs fixture-consent)"
if [ -n "$fixture_consent" ]; then
  codex_install_args=(codex)
  if [ -n "${AUROTRONE_PREPUBLISH_PLUGIN_REGISTRY_DIR:-}" ]; then
    candidate_version="${AUROTRONE_PREPUBLISH_PLUGIN_REGISTRY_CANDIDATE_VERSION:?missing candidate version}"
    codex_install_args=("npm:@aurotrone/codex@$candidate_version" --pin)
  fi
  # Published packages use the official catalog's source selection;
  # mounted candidates use only the exact companion verified above.
  aurotrone_e2e_fixture_plugin_command aurotrone -- plugins install "${codex_install_args[@]}" \
    >/tmp/aurotrone-codex-plugin-install.log 2>&1
fi

mock_pid="$(aurotrone_e2e_start_mock_openai "$MOCK_PORT" /tmp/aurotrone-mock-openai.log)"
MOCK_PORT="$(aurotrone_e2e_wait_mock_openai "$MOCK_PORT" 80 400 "" "$mock_pid" /tmp/aurotrone-mock-openai.log)"

echo "Running non-interactive onboarding..."
onboard_args=(onboard --non-interactive --accept-risk \
  --mode local \
  --auth-choice openai-api-key \
  --secret-input-mode ref \
  --gateway-port "$PORT" \
  --gateway-bind loopback \
  --skip-daemon \
  --skip-ui \
  --skip-skills \
  --skip-health \
  --json)
if [ -n "${AUROTRONE_QA_ONBOARD_FINGERPRINT:-}" ]; then
  source scripts/e2e/lib/npm-onboard-channel-agent/memory-fingerprint.sh
  record_onboard_memory
  exit 0
fi
aurotrone "${onboard_args[@]}" >/tmp/aurotrone-onboard.json

node scripts/e2e/lib/npm-onboard-channel-agent/assertions.mjs assert-onboard-state "$HOME"

aurotrone_e2e_assert_dep_absent "$DEP_SENTINEL" "$HOME/.aurotrone"

if [ "$CHANNEL_PACKAGE_MODE" = "external" ] && [ -n "$fixture_consent" ]; then
  channel_install_args=("$CHANNEL")
  if [ "${AUROTRONE_NPM_ONBOARD_USE_SOURCE_PLUGIN_PACKAGE:-0}" = "1" ] && [ "$CHANNEL" != "telegram" ]; then
    # The verified registry preserves candidate bytes through the official npm
    # installer; a local archive would not establish official plugin provenance.
    channel_install_args=("npm:@aurotrone/$CHANNEL@$candidate_version" --pin)
  fi
  aurotrone_e2e_fixture_plugin_command aurotrone -- plugins install "${channel_install_args[@]}" \
    >/tmp/aurotrone-channel-plugin-install.log 2>&1
fi

echo "Configuring $CHANNEL..."
aurotrone_e2e_run_logged channel-add "$AUROTRONE_E2E_CLI_BIN" channels add --channel "$CHANNEL" "${CHANNEL_ADD_ARGS[@]}"
node scripts/e2e/lib/npm-onboard-channel-agent/assertions.mjs assert-channel-config "$CHANNEL" "${CHANNEL_CONFIG_TOKENS[@]}"

echo "Checking status surfaces for $CHANNEL..."
aurotrone channels status --json >/tmp/aurotrone-channels-status.json 2>/tmp/aurotrone-channels-status.err
aurotrone status >/tmp/aurotrone-status.txt 2>/tmp/aurotrone-status.err
node scripts/e2e/lib/npm-onboard-channel-agent/assertions.mjs assert-status-surfaces "$CHANNEL" /tmp/aurotrone-channels-status.json /tmp/aurotrone-status.txt

echo "Running doctor after channel activation..."
aurotrone doctor --repair --non-interactive >/tmp/aurotrone-doctor.log 2>&1
if [ "$CHANNEL_PACKAGE_MODE" = "external" ]; then
  aurotrone_e2e_assert_dep_present "$DEP_SENTINEL" "$HOME/.aurotrone"
else
  aurotrone_e2e_assert_dep_absent "$DEP_SENTINEL" "$HOME/.aurotrone"
fi

node scripts/e2e/lib/npm-onboard-channel-agent/assertions.mjs configure-mock-model "$MOCK_PORT"
node scripts/e2e/lib/npm-onboard-channel-agent/assertions.mjs assert-mock-model-config "$MOCK_PORT"
node "$identity_assertions" empty
aurotrone config set logging.audit.enabled true
aurotrone config set logging.audit.executionIdentity true

echo "Running local agent turn against mocked OpenAI..."
if aurotrone agent --local \
  --agent main \
  --session-id npm-onboard-channel-agent \
  --message "Return the success marker from the test server." \
  --thinking off \
  --json >/tmp/aurotrone-agent.combined 2>&1; then
  agent_status=0
else
  agent_status=$?
fi
if [ "$agent_status" -ne 0 ]; then
  dump_debug_logs "$agent_status"
  exit "$agent_status"
fi

node scripts/e2e/lib/npm-onboard-channel-agent/assertions.mjs assert-agent-turn "$SUCCESS_MARKER" "$MOCK_REQUEST_LOG"
run_id="$(node "$identity_assertions" run-id)"

# The local CLI flushes its audit writer before exiting. Inspect once after that
# boundary; polling a read-only inspector would hide lost admission writes.
entry="$(aurotrone_e2e_package_entrypoint "$package_root")"
export AUROTRONE_SKIP_CHANNELS=1 AUROTRONE_SKIP_GMAIL_WATCHER=1 AUROTRONE_SKIP_CANVAS_HOST=1
gateway_pid="$(aurotrone_e2e_start_gateway "$entry" "$PORT" "$scenario_tmp/gateway-before.log")"
aurotrone_e2e_wait_gateway_ready "$gateway_pid" "$scenario_tmp/gateway-before.log" 300 "$PORT"
aurotrone audit --run "$run_id" --explain --json >"$scenario_tmp/identity-before.json"
execution_id="$(node "$identity_assertions" verify "$scenario_tmp/identity-before.json")"
aurotrone_e2e_stop_process "$gateway_pid"
gateway_pid=""
gateway_pid="$(aurotrone_e2e_start_gateway "$entry" "$PORT" "$scenario_tmp/gateway-after.log")"
aurotrone_e2e_wait_gateway_ready "$gateway_pid" "$scenario_tmp/gateway-after.log" 300 "$PORT"
aurotrone audit --execution "$execution_id" --explain --json >"$scenario_tmp/identity-after.json"
node "$identity_assertions" verify "$scenario_tmp/identity-after.json" "$scenario_tmp/identity-before.json" >/dev/null
echo "Installed CLI execution identity survived Gateway restart with private fixture data omitted."

echo "npm tarball onboard/channel/agent Docker E2E passed for $CHANNEL"
EOF
  echo "npm tarball onboard/channel/agent Docker E2E passed ($CHANNEL)"
else
  status=$?
  docker_e2e_print_log "$run_log"
  exit "$status"
fi
