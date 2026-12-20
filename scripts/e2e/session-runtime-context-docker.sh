#!/usr/bin/env bash

if [[ ${OSTYPE:-} == darwin* && $BASH != /bin/bash ]] && ((BASH_VERSINFO[0] > 5 || (BASH_VERSINFO[0] == 5 && BASH_VERSINFO[1] >= 3))); then
  exec /bin/bash "$0" "$@"
fi
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
source "$ROOT_DIR/scripts/lib/docker-e2e-image.sh"
source "$ROOT_DIR/scripts/lib/frozen-target-compat.sh"
aurotrone_resolve_frozen_runtime_context_contract "${AUROTRONE_DOCKER_E2E_REPO_ROOT:-$ROOT_DIR}"
aurotrone_resolve_frozen_session_cold_storage_contract "${AUROTRONE_DOCKER_E2E_REPO_ROOT:-$ROOT_DIR}"

IMAGE_NAME="$(docker_e2e_resolve_image "aurotrone-session-runtime-context-e2e" AUROTRONE_SESSION_RUNTIME_CONTEXT_E2E_IMAGE)"
CONTAINER_NAME="aurotrone-session-runtime-context-e2e-$$"
RUN_LOG="$(mktemp -t aurotrone-session-runtime-context-log.XXXXXX)"

trap 'docker_e2e_cleanup_container_run "$CONTAINER_NAME" "$RUN_LOG"' EXIT

docker_e2e_build_or_reuse "$IMAGE_NAME" session-runtime-context

echo "Running session runtime context Docker E2E..."

set +e
docker_e2e_run_with_harness \
  --name "$CONTAINER_NAME" \
  -e COREPACK_ENABLE_DOWNLOAD_PROMPT=0 \
  -e "AUROTRONE_FROZEN_TARGET_RUNTIME_CONTEXT_INPUT_MODE=$AUROTRONE_FROZEN_TARGET_RUNTIME_CONTEXT_INPUT_MODE" \
  -e "AUROTRONE_FROZEN_TARGET_SESSION_REPAIR_MODE=$AUROTRONE_FROZEN_TARGET_SESSION_REPAIR_MODE" \
  -e "AUROTRONE_FROZEN_TARGET_SESSION_COLD_STORAGE_MODE=$AUROTRONE_FROZEN_TARGET_SESSION_COLD_STORAGE_MODE" \
  "$IMAGE_NAME" \
  bash -lc 'set -euo pipefail; tsx scripts/e2e/session-runtime-context-docker-client.ts; bash scripts/e2e/lib/session-cold-storage/scenario.sh' \
  >"$RUN_LOG" 2>&1
status=$?
set -e

if [ "$status" -ne 0 ]; then
  echo "Docker session runtime context smoke failed"
  docker_e2e_print_log "$RUN_LOG"
  exit "$status"
fi

echo "OK"
