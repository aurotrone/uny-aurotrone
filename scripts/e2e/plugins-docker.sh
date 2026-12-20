#!/usr/bin/env bash

if [[ ${OSTYPE:-} == darwin* && $BASH != /bin/bash ]] && ((BASH_VERSINFO[0] > 5 || (BASH_VERSINFO[0] == 5 && BASH_VERSINFO[1] >= 3))); then
  exec /bin/bash "$0" "$@"
fi
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
source "$ROOT_DIR/scripts/lib/docker-e2e-image.sh"
source "$ROOT_DIR/scripts/lib/frozen-target-compat.sh"
SOURCE_ROOT="${AUROTRONE_DOCKER_E2E_REPO_ROOT:-$ROOT_DIR}"
IMAGE_NAME="$(docker_e2e_resolve_image "aurotrone-plugins-e2e" AUROTRONE_PLUGINS_E2E_IMAGE)"
AUROTRONE_DOCKER_E2E_LOG_PRINT_BYTES="$(
  docker_e2e_read_positive_int_env AUROTRONE_DOCKER_E2E_LOG_PRINT_BYTES 65536
)"
AURO_HUB_PREFLIGHT_BODY_MAX_BYTES="$(
  docker_e2e_read_positive_int_env AUROTRONE_PLUGINS_E2E_AUROHUB_PREFLIGHT_BODY_MAX_BYTES 1048576
)"
AURO_HUB_PREFLIGHT_TIMEOUT_MS="$(
  docker_e2e_read_positive_int_env AUROTRONE_PLUGINS_E2E_AUROHUB_PREFLIGHT_TIMEOUT_MS 30000
)"
PLUGINS_CLI_TIMEOUT="${AUROTRONE_PLUGINS_CLI_TIMEOUT:-180s}"

aurotrone_resolve_frozen_plugin_harness_capabilities "$SOURCE_ROOT"

docker_e2e_build_or_reuse "$IMAGE_NAME" plugins

AUROTRONE_TEST_STATE_SCRIPT_B64="$(docker_e2e_test_state_shell_b64 plugins empty)"
DOCKER_ENV_ARGS=(
  -e COREPACK_ENABLE_DOWNLOAD_PROMPT=0
  -e "AUROTRONE_DOCKER_E2E_LOG_PRINT_BYTES=$AUROTRONE_DOCKER_E2E_LOG_PRINT_BYTES"
  -e "AUROTRONE_PLUGINS_E2E_AUROHUB_PREFLIGHT_BODY_MAX_BYTES=$AURO_HUB_PREFLIGHT_BODY_MAX_BYTES"
  -e "AUROTRONE_PLUGINS_E2E_AUROHUB_PREFLIGHT_TIMEOUT_MS=$AURO_HUB_PREFLIGHT_TIMEOUT_MS"
  -e "AUROTRONE_PLUGINS_CLI_TIMEOUT=$PLUGINS_CLI_TIMEOUT"
  -e "AUROTRONE_TEST_STATE_SCRIPT_B64=$AUROTRONE_TEST_STATE_SCRIPT_B64"
)
aurotrone_append_frozen_plugin_harness_docker_env
for env_name in \
  AUROTRONE_PLUGIN_LIFECYCLE_TRACE \
  AUROTRONE_PLUGINS_E2E_AUROHUB \
  AUROTRONE_PLUGINS_E2E_LIVE_AUROHUB \
  AUROTRONE_PLUGINS_E2E_AUROHUB_SPEC \
  AUROTRONE_PLUGINS_E2E_AUROHUB_ID; do
  env_value="${!env_name:-}"
  if [[ -n "$env_value" && "$env_value" != "undefined" && "$env_value" != "null" ]]; then
    DOCKER_ENV_ARGS+=(-e "$env_name")
  fi
done
if [[ "${AUROTRONE_PLUGINS_E2E_LIVE_AUROHUB:-0}" = "1" ]]; then
  for env_name in \
    AUROTRONE_AUROHUB_URL \
    AUROHUB_URL \
    AUROHUB_TOKEN \
    AUROHUB_AUTH_TOKEN \
    AUROTRONE_PLUGINS_E2E_LIVE_NPM_REGISTRY; do
    env_value="${!env_name:-}"
    if [[ -n "$env_value" && "$env_value" != "undefined" && "$env_value" != "null" ]]; then
      DOCKER_ENV_ARGS+=(-e "$env_name")
    fi
  done
fi

echo "Running plugins Docker E2E..."
docker_e2e_run_logged_print_with_harness \
  plugins-run \
  "${DOCKER_ENV_ARGS[@]}" \
  "$IMAGE_NAME" \
  bash scripts/e2e/lib/plugins/sweep.sh

echo "OK"
