#!/usr/bin/env bash

if [[ ${OSTYPE:-} == darwin* && $BASH != /bin/bash ]] && ((BASH_VERSINFO[0] > 5 || (BASH_VERSINFO[0] == 5 && BASH_VERSINFO[1] >= 3))); then
  exec /bin/bash "$0" "$@"
fi
set -euo pipefail

SCRIPT_ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ROOT_DIR="${AUROTRONE_LIVE_DOCKER_REPO_ROOT:-$SCRIPT_ROOT_DIR}"
ROOT_DIR="$(cd "$ROOT_DIR" && pwd)"
TRUSTED_HARNESS_DIR="${AUROTRONE_LIVE_DOCKER_TRUSTED_HARNESS_DIR:-$SCRIPT_ROOT_DIR}"
if [[ -z "$TRUSTED_HARNESS_DIR" || ! -d "$TRUSTED_HARNESS_DIR" ]]; then
  echo "ERROR: trusted live Docker harness directory not found: ${TRUSTED_HARNESS_DIR:-<empty>}." >&2
  exit 1
fi
TRUSTED_HARNESS_DIR="$(cd "$TRUSTED_HARNESS_DIR" && pwd)"
source "$TRUSTED_HARNESS_DIR/scripts/lib/live-docker-auth.sh"
IMAGE_NAME="${AUROTRONE_IMAGE:-aurotrone:local}"
LIVE_IMAGE_NAME="${AUROTRONE_LIVE_IMAGE:-${IMAGE_NAME}-live}"
PROFILE_FILE="$(aurotrone_live_default_profile_file)"
DOCKER_AUTH_PRESTAGED=0
DOCKER_TRUSTED_HARNESS_CONTAINER_DIR="/trusted-harness"
DOCKER_TRUSTED_HARNESS_MOUNT=(-v "$TRUSTED_HARNESS_DIR":"$DOCKER_TRUSTED_HARNESS_CONTAINER_DIR":ro)

LIVE_MAX_MODELS="${AUROTRONE_LIVE_MAX_MODELS:-}"
if [[ -n "$LIVE_MAX_MODELS" && ! "$LIVE_MAX_MODELS" =~ ^\+?[0-9]+$ ]]; then
  echo "invalid AUROTRONE_LIVE_MAX_MODELS: $LIVE_MAX_MODELS" >&2
  exit 2
fi
LIVE_MODEL_TIMEOUT_MS="${AUROTRONE_LIVE_MODEL_TIMEOUT_MS:-}"
if [[ -n "$LIVE_MODEL_TIMEOUT_MS" ]]; then
  LIVE_MODEL_TIMEOUT_MS="$(aurotrone_live_read_positive_int_env AUROTRONE_LIVE_MODEL_TIMEOUT_MS "$LIVE_MODEL_TIMEOUT_MS")"
fi
aurotrone_live_init_temp_dirs

if aurotrone_live_truthy "${AUROTRONE_DOCKER_PROFILE_ENV_ONLY:-}"; then
  CONFIG_DIR="$(mktemp -d)"
  WORKSPACE_DIR="$(mktemp -d)"
  TEMP_DIRS+=("$CONFIG_DIR" "$WORKSPACE_DIR")
  AUROTRONE_DOCKER_AUTH_DIRS=none
else
  CONFIG_DIR="${AUROTRONE_CONFIG_DIR:-$HOME/.aurotrone}"
  WORKSPACE_DIR="${AUROTRONE_WORKSPACE_DIR:-$HOME/.aurotrone/workspace}"
fi
aurotrone_live_init_cache_home_dir
aurotrone_live_init_managed_home
aurotrone_live_init_profile_mount

aurotrone_live_collect_auth_for_providers "${AUROTRONE_LIVE_PROVIDERS:-},${AUROTRONE_LIVE_GATEWAY_PROVIDERS:-}"
aurotrone_live_finalize_auth_mounts

read -r -d '' LIVE_TEST_CMD <<'EOF' || true
set -euo pipefail
[ -f "$HOME/.profile" ] && [ -r "$HOME/.profile" ] && source "$HOME/.profile" || true
trusted_scripts_dir="${AUROTRONE_LIVE_DOCKER_SCRIPTS_DIR:-/src/scripts}"
source "$trusted_scripts_dir/lib/live-docker-stage.sh"
mkdir -p "$XDG_CACHE_HOME" "$COREPACK_HOME" "$NPM_CONFIG_CACHE"
chmod 700 "$XDG_CACHE_HOME" "$COREPACK_HOME" "$NPM_CONFIG_CACHE" || true
tmp_dir="$(mktemp -d)"
aurotrone_live_stage_mounted_auth
aurotrone_live_stage_workspace "$tmp_dir"
cd "$tmp_dir"
aurotrone_live_run_staged_script scripts/test-live -- src/agents/models.profiles.live.test.ts
EOF

AUROTRONE_LIVE_DOCKER_REPO_ROOT="$ROOT_DIR" "$TRUSTED_HARNESS_DIR/scripts/test-live-build-docker.sh"
if aurotrone_live_uses_managed_bind_dirs; then
  aurotrone_live_chown_bind_dirs_for_container_user \
    "$LIVE_IMAGE_NAME" \
    "$DOCKER_USER" \
    "$CACHE_HOME_DIR" \
    "${DOCKER_HOME_DIR:-}"
fi

echo "==> Run live model tests (profile keys)"
echo "==> Target: src/agents/models.profiles.live.test.ts"
echo "==> Profile env only: ${AUROTRONE_DOCKER_PROFILE_ENV_ONLY:-0}"
echo "==> Profile file: $PROFILE_STATUS"
echo "==> External auth dirs: ${AUTH_DIRS_CSV:-none}"
echo "==> External auth files: ${AUTH_FILES_CSV:-none}"
DOCKER_RUN_ARGS=()
aurotrone_live_init_docker_run_args DOCKER_RUN_ARGS "${AUROTRONE_LIVE_MODELS_DOCKER_RUN_TIMEOUT:-2100s}"
DOCKER_RUN_ARGS+=(--rm -t \
  -u "$DOCKER_USER" \
  --entrypoint bash \
  -e COREPACK_ENABLE_DOWNLOAD_PROMPT=0 \
  -e HOME=/home/node \
  -e NODE_OPTIONS="$(aurotrone_live_container_node_options)" \
  -e AUROTRONE_SKIP_CHANNELS=1 \
  -e AUROTRONE_SUPPRESS_NOTES=1 \
  -e AUROTRONE_DOCKER_AUTH_PRESTAGED="$DOCKER_AUTH_PRESTAGED" \
  -e AUROTRONE_DOCKER_AUTH_DIRS_RESOLVED="$AUTH_DIRS_CSV" \
  -e AUROTRONE_DOCKER_AUTH_FILES_RESOLVED="$AUTH_FILES_CSV" \
  -e AUROTRONE_LIVE_DOCKER_SCRIPTS_DIR="${DOCKER_TRUSTED_HARNESS_CONTAINER_DIR}/scripts" \
  -e AUROTRONE_LIVE_DOCKER_SOURCE_STAGE_MODE="${AUROTRONE_LIVE_DOCKER_SOURCE_STAGE_MODE:-copy}" \
  -e AUROTRONE_LIVE_TEST=1 \
  -e AUROTRONE_LIVE_MODELS="${AUROTRONE_LIVE_MODELS:-modern}" \
  -e AUROTRONE_LIVE_PROVIDERS="${AUROTRONE_LIVE_PROVIDERS:-}" \
  -e AUROTRONE_LIVE_MAX_MODELS="$LIVE_MAX_MODELS" \
  -e AUROTRONE_LIVE_MODEL_TIMEOUT_MS="$LIVE_MODEL_TIMEOUT_MS" \
  -e AUROTRONE_LIVE_REQUIRE_PROFILE_KEYS="${AUROTRONE_LIVE_REQUIRE_PROFILE_KEYS:-}" \
  -e AUROTRONE_LIVE_GATEWAY_MODELS="${AUROTRONE_LIVE_GATEWAY_MODELS:-}" \
  -e AUROTRONE_LIVE_GATEWAY_PROVIDERS="${AUROTRONE_LIVE_GATEWAY_PROVIDERS:-}" \
  -e AUROTRONE_LIVE_GATEWAY_MAX_MODELS="${AUROTRONE_LIVE_GATEWAY_MAX_MODELS:-}" \
  -e AUROTRONE_VITEST_FS_MODULE_CACHE=0)
aurotrone_live_append_array DOCKER_RUN_ARGS DOCKER_HOME_MOUNT
aurotrone_live_append_array DOCKER_RUN_ARGS DOCKER_TRUSTED_HARNESS_MOUNT
DOCKER_RUN_ARGS+=(\
  -v "$CACHE_HOME_DIR":/home/node/.cache \
  -v "$ROOT_DIR":/src:ro \
  -v "$CONFIG_DIR":/home/node/.aurotrone \
  -v "$WORKSPACE_DIR":/home/node/.aurotrone/workspace)
aurotrone_live_append_array DOCKER_RUN_ARGS EXTERNAL_AUTH_MOUNTS
aurotrone_live_append_array DOCKER_RUN_ARGS PROFILE_MOUNT
DOCKER_RUN_ARGS+=(\
  "$LIVE_IMAGE_NAME" \
  -lc "$LIVE_TEST_CMD")
"${DOCKER_RUN_ARGS[@]}"
