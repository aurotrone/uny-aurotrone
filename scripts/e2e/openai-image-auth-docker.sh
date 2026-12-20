#!/usr/bin/env bash

if [[ ${OSTYPE:-} == darwin* && $BASH != /bin/bash ]] && ((BASH_VERSINFO[0] > 5 || (BASH_VERSINFO[0] == 5 && BASH_VERSINFO[1] >= 3))); then
  exec /bin/bash "$0" "$@"
fi


set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
source "$ROOT_DIR/scripts/lib/docker-e2e-image.sh"

IMAGE_NAME="$(docker_e2e_resolve_image "aurotrone-openai-image-auth-e2e" AUROTRONE_OPENAI_IMAGE_AUTH_E2E_IMAGE)"
SKIP_BUILD="${AUROTRONE_OPENAI_IMAGE_AUTH_E2E_SKIP_BUILD:-0}"

docker_e2e_build_or_reuse "$IMAGE_NAME" openai-image-auth "$ROOT_DIR/scripts/e2e/Dockerfile" "$ROOT_DIR" "" "$SKIP_BUILD"
AUROTRONE_TEST_STATE_SCRIPT_B64="$(docker_e2e_test_state_shell_b64 openai-image-auth empty)"

echo "Running OpenAI image auth Docker E2E..."

docker_e2e_run_logged_with_harness openai-image-auth \
  -e "OPENAI_API_KEY=sk-aurotrone-image-auth-e2e" \
  -e "AUROTRONE_QA_ALLOW_LOCAL_IMAGE_PROVIDER=1" \
  -e "AUROTRONE_TEST_STATE_SCRIPT_B64=$AUROTRONE_TEST_STATE_SCRIPT_B64" \
  -i "$IMAGE_NAME" bash -lc '
set -euo pipefail
source scripts/lib/aurotrone-e2e-instance.sh
aurotrone_e2e_eval_test_state_from_b64 "${AUROTRONE_TEST_STATE_SCRIPT_B64:?missing AUROTRONE_TEST_STATE_SCRIPT_B64}"
export AUROTRONE_SKIP_CHANNELS=1
export AUROTRONE_SKIP_GMAIL_WATCHER=1
export AUROTRONE_SKIP_CRON=1
export AUROTRONE_SKIP_CANVAS_HOST=1

tsx test/e2e/qa-lab/runtime/openai-image-auth-docker-client.ts
'
