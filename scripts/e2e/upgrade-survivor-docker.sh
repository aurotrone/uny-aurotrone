#!/usr/bin/env bash

if [[ ${OSTYPE:-} == darwin* && $BASH != /bin/bash ]] && ((BASH_VERSINFO[0] > 5 || (BASH_VERSINFO[0] == 5 && BASH_VERSINFO[1] >= 3))); then
  exec /bin/bash "$0" "$@"
fi
set -euo pipefail

PACKAGE_TGZ=""
AUTO_PREPUBLISH_PLUGIN_REGISTRY_ROOT=""
UPGRADE_SCENARIO_STAGE=""
WORKER_RUNTIME_HOST_ROOT=""
LIMITS_SUMMARY=""
run_completed="0"
diagnostics_ready=0
cleanup_outer() {
  local exit_status="$?"
  trap - EXIT
  set +e


  if [ "$exit_status" -eq 0 ] && [ "$run_completed" != "1" ]; then
    echo "Upgrade survivor exited before the scenario completed." >&2
    exit_status=1
  fi
  if [ "$exit_status" -ne 0 ]; then
    if [ "$diagnostics_ready" = "1" ]; then
      publish_diagnostics ||
        echo "Upgrade survivor diagnostics missing; preserving original lane failure." >&2
    else
      echo "Upgrade survivor diagnostics missing: no private capture prepared." >&2
    fi
  fi
  if [ "$exit_status" -eq 0 ] && [ "${AUROTRONE_UPGRADE_SURVIVOR_PUBLISHED_BASELINE:-0}" = "1" ] && [ "$diagnostics_ready" = "1" ]; then
    publish_diagnostics passed ||
      echo "Upgrade survivor diagnostics missing: successful receipt was not published." >&2
  fi
  if [ -n "$PACKAGE_TGZ" ]; then
    docker_e2e_cleanup_package_tgz "$PACKAGE_TGZ"
  fi
  if [ -n "$AUTO_PREPUBLISH_PLUGIN_REGISTRY_ROOT" ]; then
    rm -rf "$AUTO_PREPUBLISH_PLUGIN_REGISTRY_ROOT"
  fi
  if [ -n "$UPGRADE_SCENARIO_STAGE" ]; then
    rm -rf "$UPGRADE_SCENARIO_STAGE"
  fi
  if [ -n "$WORKER_RUNTIME_HOST_ROOT" ]; then
    if [ "$exit_status" -eq 0 ] && [ "$run_completed" = "1" ]; then

      if ! docker_e2e_docker_cmd run --rm --network none \
        --entrypoint rm \
        -v "$WORKER_RUNTIME_HOST_ROOT:/tmp/aurotrone-worker-cleanup" \
        "$IMAGE_NAME" -rf -- /tmp/aurotrone-worker-cleanup/runtime ||
        ! rm -rf "$WORKER_RUNTIME_HOST_ROOT"; then
        echo "Worker-cell runtime cleanup failed: $WORKER_RUNTIME_HOST_ROOT" >&2
        exit_status=1
      fi
    else
      echo "Preserved failed synthetic worker-cell state: $WORKER_RUNTIME_HOST_ROOT" >&2
    fi
  fi
  if [ -n "${CRON_REQUESTER_BUILD_DIR:-}" ]; then
    rm -rf "$CRON_REQUESTER_BUILD_DIR"
  fi
  if [ -n "${CRON_REQUESTER_IMAGE:-}" ]; then
    docker_e2e_docker_cmd image rm "$CRON_REQUESTER_IMAGE" >/dev/null 2>&1 || true
  fi
  if [ "$exit_status" -ne 0 ]; then
    printf '[upgrade-survivor] FAILED (exit %s)\n' "$exit_status" >&2
  fi
  if [ -n "$LIMITS_SUMMARY" ]; then
    if [ -n "${GITHUB_STEP_SUMMARY:-}" ] && [ -s "$LIMITS_SUMMARY" ]; then
      cat "$LIMITS_SUMMARY" >> "$GITHUB_STEP_SUMMARY" || exit_status=1
    fi
    rm -f "$LIMITS_SUMMARY"
  fi
  exit "$exit_status"
}
trap cleanup_outer EXIT

HARNESS_ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
ROOT_DIR="$(cd "${AUROTRONE_DOCKER_E2E_REPO_ROOT:-$HARNESS_ROOT_DIR}" && pwd)"
DOCKER_E2E_HARNESS_ROOT_DIR="$HARNESS_ROOT_DIR"
source "$HARNESS_ROOT_DIR/scripts/lib/docker-e2e-image.sh"
source "$HARNESS_ROOT_DIR/scripts/lib/docker-e2e-package.sh"
source "$HARNESS_ROOT_DIR/scripts/lib/upgrade-survivor-diagnostics.sh"
source "$HARNESS_ROOT_DIR/scripts/lib/aurotrone-e2e-instance.sh"
source "$HARNESS_ROOT_DIR/scripts/lib/frozen-target-compat.sh"
source "$HARNESS_ROOT_DIR/scripts/e2e/lib/prepublish-plugin-registry.sh"

UPGRADE_SCENARIO_ARGS=()
UPGRADE_COMPAT_ENV_ARGS=()
UPGRADE_SCENARIO_STAGE=""
CRON_REQUESTER_BUILD_DIR=""
CRON_REQUESTER_IMAGE=""
UPGRADE_RUNNER="$HARNESS_ROOT_DIR/scripts/e2e/lib/upgrade-survivor/run.sh"
UPGRADE_SCENARIO_DIR=""
UPGRADE_TARGET_TRAIN=""
UPGRADE_TRUSTED_ASSERTIONS="scripts/e2e/lib/upgrade-survivor/assertions.mjs"
UPGRADE_TRUSTED_DIAGNOSTICS="/app/scripts/e2e/lib/upgrade-survivor/diagnostics.mjs"
context_status=0
aurotrone_prepare_frozen_target_context "$ROOT_DIR" || context_status=$?
case "$context_status" in
  0)
    UPGRADE_TARGET_TRAIN="$(node --input-type=module - "$ROOT_DIR" "$AUROTRONE_SELECTED_SHA" "$HARNESS_ROOT_DIR/scripts/lib/release-version.mjs" <<'NODE'
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";
const [root, sha, classifier] = process.argv.slice(2);
const { parseReleaseVersion, classifyReleaseTrain } = await import(pathToFileURL(classifier).href);
const { version } = JSON.parse(execFileSync("git", ["-C", root, "show", `${sha}:package.json`], { encoding: "utf8" }));
const parsed = typeof version === "string" ? parseReleaseVersion(version) : null;
if (!parsed) throw new Error("Selected upgrade target has an invalid release version.");
const train = classifyReleaseTrain(parsed);
if (train === "unsupported-extended-stable-correction") {
  throw new Error("Selected extended-stable target has an unsupported correction version.");
}
process.stdout.write(train);
NODE
)"
    ;;
  1) ;;
  *) exit "$context_status" ;;
esac
aurotrone_resolve_frozen_upgrade_survivor_capabilities "$ROOT_DIR"
aurotrone_resolve_frozen_upgrade_skill_library_contract "$ROOT_DIR"
UPGRADE_COMPAT_ENV_ARGS+=(
  -e "AUROTRONE_FROZEN_UPGRADE_SURVIVOR_SKILL_LIBRARY_MODE=$AUROTRONE_FROZEN_UPGRADE_SURVIVOR_SKILL_LIBRARY_MODE"
  -e "AUROTRONE_FROZEN_UPGRADE_SURVIVOR_TOOL_SEARCH_RECIPE=$AUROTRONE_FROZEN_UPGRADE_SURVIVOR_TOOL_SEARCH_RECIPE"
  -e "AUROTRONE_FROZEN_UPGRADE_SURVIVOR_MEMBERSHIP_MODE=$AUROTRONE_FROZEN_UPGRADE_SURVIVOR_MEMBERSHIP_MODE"
)
if [ -n "${AUROTRONE_UPGRADE_SURVIVOR_VOLUME_IDEMPOTENCE_BUDGET_SECONDS:-}" ]; then
  UPGRADE_COMPAT_ENV_ARGS+=(-e "AUROTRONE_UPGRADE_SURVIVOR_VOLUME_IDEMPOTENCE_BUDGET_SECONDS=$AUROTRONE_UPGRADE_SURVIVOR_VOLUME_IDEMPOTENCE_BUDGET_SECONDS")
fi
if [ "$UPGRADE_TARGET_TRAIN" = extended-stable ]; then
  if [ -n "${AUROTRONE_UPGRADE_SURVIVOR_LIVE_MODELS:-}" ]; then
    echo "Selected extended-stable target does not support AUROTRONE_UPGRADE_SURVIVOR_LIVE_MODELS with its frozen upgrade survivor runner." >&2
    exit 2
  elif [ "${AUROTRONE_UPGRADE_SURVIVOR_LIVE_OPENAI:-0}" = "1" ]; then
    echo "Selected extended-stable target does not support AUROTRONE_UPGRADE_SURVIVOR_LIVE_OPENAI with its frozen upgrade survivor runner." >&2
    exit 2
  fi


  UPGRADE_SCENARIO_DIR="$(aurotrone_resolve_frozen_target_file \
    "$ROOT_DIR" scripts/e2e/lib/upgrade-survivor)"
  if [ -z "$UPGRADE_SCENARIO_DIR" ]; then
    echo "Selected extended-stable target does not provide an upgrade scenario." >&2
    exit 2
  fi
  UPGRADE_RUNNER="$UPGRADE_SCENARIO_DIR/run.sh"
  UPGRADE_TRUSTED_ASSERTIONS="/tmp/aurotrone-release-harness/scripts/e2e/lib/upgrade-survivor/assertions.mjs"
  UPGRADE_TRUSTED_DIAGNOSTICS="/tmp/aurotrone-release-harness/scripts/e2e/lib/upgrade-survivor/diagnostics.mjs"
  UPGRADE_NPM_PUBLISH_PLAN="$(aurotrone_resolve_frozen_target_file \
    "$ROOT_DIR" scripts/lib/npm-publish-plan.mjs)"
  UPGRADE_WINDOWS_HELPERS="$(aurotrone_resolve_frozen_target_file \
    "$ROOT_DIR" scripts/windows-cmd-helpers.mjs)"
  DOCKER_E2E_WINDOWS_HELPERS_PATH="$UPGRADE_WINDOWS_HELPERS"
  UPGRADE_BOUNDED_RESPONSE="$HARNESS_ROOT_DIR/scripts/lib/bounded-response.mjs"
  UPGRADE_DIAGNOSTICS="$HARNESS_ROOT_DIR/scripts/e2e/lib/upgrade-survivor/diagnostics.mjs"
  UPGRADE_NPM_REGISTRY_SERVER="$HARNESS_ROOT_DIR/scripts/e2e/lib/plugins/npm-registry-server.mjs"
  UPGRADE_PLUGIN_INDEX="$(aurotrone_resolve_frozen_target_file \
    "$ROOT_DIR" scripts/e2e/lib/plugin-index-sqlite.mjs)"
  UPGRADE_ENV_LIMITS="$(aurotrone_resolve_frozen_target_file \
    "$ROOT_DIR" scripts/e2e/lib/env-limits.mjs)"
  UPGRADE_TEXT_FILE_UTILS="$(aurotrone_resolve_frozen_target_file \
    "$ROOT_DIR" scripts/e2e/lib/text-file-utils.mjs)"


  UPGRADE_SCENARIO_STAGE="$(mktemp -d "${TMPDIR:-/tmp}/aurotrone-upgrade-scenario.XXXXXX")"
  cp -R "$UPGRADE_SCENARIO_DIR/." "$UPGRADE_SCENARIO_STAGE/"
  cp "$UPGRADE_DIAGNOSTICS" "$UPGRADE_SCENARIO_STAGE/diagnostics.mjs"
  cp "$HARNESS_ROOT_DIR/scripts/e2e/lib/upgrade-survivor/backup-rollback-summary.mjs" "$UPGRADE_SCENARIO_STAGE/backup-rollback-summary.mjs"
  cp "$HARNESS_ROOT_DIR/scripts/e2e/lib/upgrade-survivor/native-assignment-summary.mjs" "$UPGRADE_SCENARIO_STAGE/native-assignment-summary.mjs"
  cp "$HARNESS_ROOT_DIR/scripts/e2e/lib/upgrade-survivor/plugin-policy-summary.mjs" "$UPGRADE_SCENARIO_STAGE/plugin-policy-summary.mjs"
  cp "$HARNESS_ROOT_DIR/scripts/e2e/lib/upgrade-survivor/observations.mjs" "$UPGRADE_SCENARIO_STAGE/observations.mjs"
  cp "$HARNESS_ROOT_DIR/scripts/e2e/lib/upgrade-survivor/package-activation-recovery.mjs" "$UPGRADE_SCENARIO_STAGE/package-activation-recovery.mjs"
  chmod 0755 "$UPGRADE_SCENARIO_STAGE"
  UPGRADE_SCENARIO_ARGS+=(
    -v "$UPGRADE_SCENARIO_STAGE:/app/scripts/e2e/lib/upgrade-survivor:ro"
    -v "$HARNESS_ROOT_DIR/extensions/qa-lab/update-oracle.ts:/tmp/aurotrone-release-harness/extensions/qa-lab/update-oracle.ts:ro"
    -v "$UPGRADE_NPM_REGISTRY_SERVER:/app/scripts/e2e/lib/plugins/npm-registry-server.mjs:ro"
    -v "$UPGRADE_NPM_PUBLISH_PLAN:/app/scripts/lib/npm-publish-plan.mjs:ro"
    -v "$UPGRADE_BOUNDED_RESPONSE:/app/scripts/lib/bounded-response.mjs:ro"
    -v "$UPGRADE_PLUGIN_INDEX:/app/scripts/e2e/lib/plugin-index-sqlite.mjs:ro"
    -v "$UPGRADE_ENV_LIMITS:/app/scripts/e2e/lib/env-limits.mjs:ro"
    -v "$UPGRADE_TEXT_FILE_UTILS:/app/scripts/e2e/lib/text-file-utils.mjs:ro"
  )
fi

IMAGE_NAME="$(docker_e2e_resolve_image "aurotrone-upgrade-survivor-e2e" AUROTRONE_UPGRADE_SURVIVOR_E2E_IMAGE)"
SKIP_BUILD="${AUROTRONE_UPGRADE_SURVIVOR_E2E_SKIP_BUILD:-0}"
DOCKER_RUN_TIMEOUT="${AUROTRONE_UPGRADE_SURVIVOR_DOCKER_RUN_TIMEOUT:-1200s}"
COMMAND_TIMEOUT="${AUROTRONE_UPGRADE_SURVIVOR_COMMAND_TIMEOUT:-900s}"
BASELINE_SPEC="${AUROTRONE_UPGRADE_SURVIVOR_BASELINE_SPEC:-}"
SCENARIO="${AUROTRONE_UPGRADE_SURVIVOR_SCENARIO:-base}"
SURVIVOR_RUNTIME_ROOT="${AUROTRONE_UPGRADE_SURVIVOR_RUNTIME_ROOT:-/tmp/aurotrone-upgrade-survivor-runtime}"
UPDATE_RESTART_MODE="${AUROTRONE_UPGRADE_SURVIVOR_UPDATE_RESTART_MODE:-manual}"
if [ "$SCENARIO" = "git-release" ]; then
  export AUROTRONE_UPGRADE_SURVIVOR_PUBLISHED_BASELINE=1

  BASELINE_SPEC="${BASELINE_SPEC:-aurotrone@2026.11.12}"

  DOCKER_RUN_TIMEOUT="${AUROTRONE_UPGRADE_SURVIVOR_DOCKER_RUN_TIMEOUT:-14400s}"
  COMMAND_TIMEOUT="${AUROTRONE_UPGRADE_SURVIVOR_COMMAND_TIMEOUT:-1800s}"

  export AUROTRONE_DOCKER_E2E_RUN_TIMEOUT="${AUROTRONE_DOCKER_E2E_RUN_TIMEOUT:-14700s}"

  export AUROTRONE_DOCKER_E2E_MEMORY="${AUROTRONE_DOCKER_E2E_MEMORY:-12g}"
elif [ "${AUROTRONE_UPGRADE_SURVIVOR_PUBLISHED_BASELINE:-0}" = 1 ] &&
  { [ "$SCENARIO" = legacy-operator-state ] || [ "$SCENARIO" = plugin-deps-cleanup ]; }; then

  DOCKER_RUN_TIMEOUT="${AUROTRONE_UPGRADE_SURVIVOR_DOCKER_RUN_TIMEOUT:-2700s}"
  COMMAND_TIMEOUT="${AUROTRONE_UPGRADE_SURVIVOR_COMMAND_TIMEOUT:-1500s}"
fi
if [ "$SCENARIO" = "abandoned-update" ] && [ -z "${AUROTRONE_UPGRADE_SURVIVOR_UPDATE_RESTART_MODE:-}" ]; then
  UPDATE_RESTART_MODE="auto-auth"
fi
START_BUDGET_SECONDS="$(aurotrone_e2e_read_positive_int_env AUROTRONE_UPGRADE_SURVIVOR_START_BUDGET_SECONDS 300)"
STATUS_BUDGET_SECONDS="$(aurotrone_e2e_read_positive_int_env AUROTRONE_UPGRADE_SURVIVOR_STATUS_BUDGET_SECONDS 30)"
PROBE_TIMEOUT_MS="$(aurotrone_e2e_read_nonnegative_int_env AUROTRONE_UPGRADE_SURVIVOR_PROBE_TIMEOUT_MS 60000)"
PROBE_ATTEMPT_TIMEOUT_MS="$(
  aurotrone_e2e_read_positive_int_env AUROTRONE_UPGRADE_SURVIVOR_PROBE_ATTEMPT_TIMEOUT_MS 5000
)"
PROBE_MAX_BODY_BYTES="$(
  aurotrone_e2e_read_positive_int_env AUROTRONE_UPGRADE_SURVIVOR_PROBE_MAX_BODY_BYTES 1048576
)"
ROOT_MANAGED_VPS="${AUROTRONE_UPGRADE_SURVIVOR_ROOT_MANAGED_VPS:-0}"
LIVE_MODEL_ROWS="$(node "$HARNESS_ROOT_DIR/scripts/e2e/lib/upgrade-survivor/live-models.mjs" rows)"
LIVE_ENABLED=0
LIVE_MODEL_ENV_ARGS=()
if [ -n "$LIVE_MODEL_ROWS" ]; then
  LIVE_ENABLED=1
  if [ "${AUROTRONE_UPGRADE_SURVIVOR_PUBLISHED_BASELINE:-0}" != "1" ]; then
    echo "Live survivor turns require AUROTRONE_UPGRADE_SURVIVOR_PUBLISHED_BASELINE=1" >&2
    exit 2
  fi
  LIVE_MODEL_TIMEOUT_SECONDS="$(
    aurotrone_e2e_read_positive_int_env AUROTRONE_UPGRADE_SURVIVOR_LIVE_OPENAI_TIMEOUT_SECONDS 180
  )"
  LIVE_MODEL_ENV_ARGS=(
    -e AUROTRONE_UPGRADE_SURVIVOR_LIVE_MODELS="${AUROTRONE_UPGRADE_SURVIVOR_LIVE_MODELS:-}"
    -e AUROTRONE_UPGRADE_SURVIVOR_LIVE_OPENAI="${AUROTRONE_UPGRADE_SURVIVOR_LIVE_OPENAI:-0}"
    -e AUROTRONE_UPGRADE_SURVIVOR_LIVE_OPENAI_MODEL="${AUROTRONE_UPGRADE_SURVIVOR_LIVE_OPENAI_MODEL:-openai/gpt-5.5}"
    -e AUROTRONE_UPGRADE_SURVIVOR_LIVE_OPENAI_TIMEOUT_SECONDS="$LIVE_MODEL_TIMEOUT_SECONDS"
  )
  while IFS=$'\t' read -r live_model live_provider live_key_env live_artifact; do
    LIVE_MODEL_ENV_ARGS+=(-e "$live_key_env")
  done <<<"$LIVE_MODEL_ROWS"
fi

if { [ "$SCENARIO" = "sqlite-volume" ] || [ "$SCENARIO" = "recovery-cleanup" ] || [ "$SCENARIO" = "legacy-operator-state" ] || [ "$SCENARIO" = "cron-scheduled-authority" ]; } && [ "${AUROTRONE_UPGRADE_SURVIVOR_PUBLISHED_BASELINE:-0}" != "1" ]; then
  echo "$SCENARIO requires AUROTRONE_UPGRADE_SURVIVOR_PUBLISHED_BASELINE=1" >&2
  exit 1
fi
if [ "$SCENARIO" = "mobile-pairing-reconnect" ] && [ "${AUROTRONE_UPGRADE_SURVIVOR_PUBLISHED_BASELINE:-0}" != "1" ]; then
  echo "mobile-pairing-reconnect requires AUROTRONE_UPGRADE_SURVIVOR_PUBLISHED_BASELINE=1" >&2
  exit 1
fi
if [ "$SCENARIO" = "boot-plugin-convergence" ] && {
  [ "${AUROTRONE_UPGRADE_SURVIVOR_PUBLISHED_BASELINE:-0}" != "1" ] ||
    [ "$UPDATE_RESTART_MODE" != "manual" ] ||
    [ "$ROOT_MANAGED_VPS" != "0" ] || [ "$LIVE_ENABLED" != "0" ];
}; then
  echo "boot-plugin-convergence requires a published baseline, isolated manual restart, and no live provider" >&2
  exit 2
fi
if [ "$SCENARIO" = "recovery-cleanup" ] && { [ "$UPDATE_RESTART_MODE" != "manual" ] || [ "$ROOT_MANAGED_VPS" != "0" ] || [ "$LIVE_ENABLED" != "0" ]; }; then
  echo "recovery-cleanup requires the isolated manual-restart fixture without live provider credentials" >&2
  exit 1
fi
if [ "$SCENARIO" = "mobile-pairing-reconnect" ] && { [ "$UPDATE_RESTART_MODE" != "manual" ] || [ "$ROOT_MANAGED_VPS" != "0" ] || [ "$LIVE_ENABLED" != "0" ]; }; then
  echo "mobile-pairing-reconnect requires the isolated manual-restart fixture without live provider credentials" >&2
  exit 1
fi

if [ "$SCENARIO" = "abandoned-update" ] && {
  [ "${AUROTRONE_UPGRADE_SURVIVOR_PUBLISHED_BASELINE:-0}" != "1" ] ||
  [ "$UPDATE_RESTART_MODE" != "auto-auth" ] || [ "$ROOT_MANAGED_VPS" != "0" ] || [ "$LIVE_ENABLED" != "0" ];
}; then
  echo "abandoned-update requires the published baseline, auto-auth service fixture, and no live provider" >&2
  exit 1
fi

if [ "$SCENARIO" = "package-installed-recovery" ] && {
  [ "${AUROTRONE_UPGRADE_SURVIVOR_PUBLISHED_BASELINE:-0}" != "0" ] ||
  [ -n "$BASELINE_SPEC" ] || [ "$UPDATE_RESTART_MODE" != "manual" ] ||
  [ "$ROOT_MANAGED_VPS" != "0" ] || [ "$LIVE_ENABLED" != "0" ];
}; then
  echo "package-installed-recovery requires an isolated current packed writer, manual restart, and no live provider" >&2
  exit 1
fi

if [ "$SCENARIO" = "projects-doctor" ] || [ "$SCENARIO" = "projects-startup-migration" ] || [ "$SCENARIO" = "cron-owner-doctor" ] || [ "$SCENARIO" = "cron-requester-admission" ]; then
  worker_baseline_supported=0
  if { [ "$SCENARIO" != "cron-requester-admission" ] && [ "$BASELINE_SPEC" = "aurotrone@2026.9.4" ]; } ||
    { [ "$SCENARIO" = "cron-owner-doctor" ] && [ "$BASELINE_SPEC" = "aurotrone@2026.9.7" ]; } ||
    { [ "$SCENARIO" = "cron-requester-admission" ] && { [ "$BASELINE_SPEC" = "aurotrone@2026.11.5" ] || [ "$BASELINE_SPEC" = "aurotrone@2026.12.7" ]; }; }; then
    worker_baseline_supported=1
  fi
  if [ "${AUROTRONE_UPGRADE_SURVIVOR_PUBLISHED_BASELINE:-0}" != "1" ] ||
    [ "$worker_baseline_supported" != "1" ] ||
    [ "$UPDATE_RESTART_MODE" != "manual" ] || [ "$ROOT_MANAGED_VPS" != "0" ] || [ "$LIVE_ENABLED" != "0" ]; then
    echo "$SCENARIO requires its audited published baseline, manual restart, isolated state, and no live provider" >&2
    exit 1
  fi
fi

if [ "$SCENARIO" = "workshop-doctor-recovery" ] && {
  [ "${AUROTRONE_UPGRADE_SURVIVOR_PUBLISHED_BASELINE:-0}" != "1" ] ||
  [ "$UPDATE_RESTART_MODE" != "manual" ] || [ "$ROOT_MANAGED_VPS" != "0" ] || [ "$LIVE_ENABLED" != "0" ];
}; then
  echo "workshop-doctor-recovery requires the published baseline, manual restart, and no live provider" >&2
  exit 1
fi

resolve_lane_artifact_suffix() {
  if [ -n "${AUROTRONE_DOCKER_ALL_LANE_NAME:-}" ]; then
    printf "%s" "$AUROTRONE_DOCKER_ALL_LANE_NAME"
    return
  fi

  if [ "$ROOT_MANAGED_VPS" = "1" ]; then
    printf "root-managed-vps-upgrade"
  elif [ "$UPDATE_RESTART_MODE" = "auto-auth" ]; then
    printf "update-restart-auth"
  elif [ "${AUROTRONE_UPGRADE_SURVIVOR_PUBLISHED_BASELINE:-0}" = "1" ]; then
    printf "published-upgrade-survivor"
  else
    printf "upgrade-survivor"
  fi

  if [ -n "${BASELINE_SPEC// }" ]; then
    printf -- "-%s" "$BASELINE_SPEC"
  fi
  if [ "$SCENARIO" != "base" ]; then
    printf -- "-%s" "$SCENARIO"
  fi
}

LANE_ARTIFACT_SUFFIX="$(resolve_lane_artifact_suffix)"
LANE_ARTIFACT_SUFFIX="${LANE_ARTIFACT_SUFFIX//[^A-Za-z0-9_.-]/_}"
ARTIFACT_DIR="${AUROTRONE_UPGRADE_SURVIVOR_ARTIFACT_DIR:-$ROOT_DIR/.artifacts/upgrade-survivor/$LANE_ARTIFACT_SUFFIX}"
UPGRADE_LIMITS_ARGS=()
prepare_limit_summary() {
  if [ "${GITHUB_ACTIONS:-}" != "true" ]; then
    return 0
  fi
  LIMITS_SUMMARY="$(mktemp "$ARTIFACT_DIR/limit-warnings.XXXXXX")"
  chmod 666 "$LIMITS_SUMMARY"
  UPGRADE_LIMITS_ARGS=(
    -e GITHUB_ACTIONS
    -e GITHUB_STEP_SUMMARY=/tmp/aurotrone-limits-summary.md
    -v "$LIMITS_SUMMARY:/tmp/aurotrone-limits-summary.md"
  )
}
DOCKER_RUN_USER_ARGS=()
UPGRADE_ENTRYPOINT=()
if [ "$UPDATE_RESTART_MODE" = auto-auth ] ||
  [ "$SCENARIO" = package-installed-recovery ]; then

  DOCKER_RUN_USER_ARGS+=(--user root --cgroupns private --cap-add SYS_ADMIN --cap-add MAC_OVERRIDE --security-opt apparmor=unconfined)
  UPGRADE_ENTRYPOINT=(bash /tmp/aurotrone-release-harness/scripts/e2e/lib/upgrade-survivor/cgroup-entrypoint.sh)
fi
PROBE_ENV_ARGS=(
  -e AUROTRONE_UPGRADE_SURVIVOR_PROBE_TIMEOUT_MS="$PROBE_TIMEOUT_MS"
  -e AUROTRONE_UPGRADE_SURVIVOR_PROBE_ATTEMPT_TIMEOUT_MS="$PROBE_ATTEMPT_TIMEOUT_MS"
  -e AUROTRONE_UPGRADE_SURVIVOR_PROBE_MAX_BODY_BYTES="$PROBE_MAX_BODY_BYTES"
)
if [ -n "${AUROTRONE_UPGRADE_SURVIVOR_READYZ_ALLOW_FAILING:-}" ]; then
  PROBE_ENV_ARGS+=(
    -e AUROTRONE_UPGRADE_SURVIVOR_READYZ_ALLOW_FAILING="$AUROTRONE_UPGRADE_SURVIVOR_READYZ_ALLOW_FAILING"
  )
fi
if [ -n "${AUROTRONE_UPGRADE_SURVIVOR_READYZ_ALLOW_DEGRADED:-}" ]; then
  PROBE_ENV_ARGS+=(
    -e AUROTRONE_UPGRADE_SURVIVOR_READYZ_ALLOW_DEGRADED="$AUROTRONE_UPGRADE_SURVIVOR_READYZ_ALLOW_DEGRADED"
  )
fi
if [ "$ROOT_MANAGED_VPS" = "1" ]; then
  if [ "${AUROTRONE_UPGRADE_SURVIVOR_PUBLISHED_BASELINE:-0}" != "1" ]; then
    echo "AUROTRONE_UPGRADE_SURVIVOR_ROOT_MANAGED_VPS=1 requires AUROTRONE_UPGRADE_SURVIVOR_PUBLISHED_BASELINE=1" >&2
    exit 1
  fi
  DOCKER_RUN_USER_ARGS+=(--user root -e HOME=/root -e USER=root)
fi

normalize_npm_candidate() {
  local raw="$1"
  case "$raw" in
    aurotrone@*)
      printf '%s\n' "$raw"
      ;;
    *@*)
      echo "AUROTRONE_UPGRADE_SURVIVOR_CANDIDATE must be current, latest, beta, aurotrone@<version>, a bare version, or a .tgz path." >&2
      return 1
      ;;
    *)
      printf 'aurotrone@%s\n' "$raw"
      ;;
  esac
}

if [ "${AUROTRONE_UPGRADE_SURVIVOR_PUBLISHED_BASELINE:-0}" = "1" ]; then
  DOCKER_E2E_TRACE_CPU_PROBE=1
  if [ -z "${BASELINE_SPEC// }" ]; then
    echo "AUROTRONE_UPGRADE_SURVIVOR_BASELINE_SPEC is required for published upgrade survivor" >&2
    exit 1
  fi

  mkdir -p "$ARTIFACT_DIR"
  if [ "$SCENARIO" = "projects-doctor" ] || [ "$SCENARIO" = "projects-startup-migration" ] || [ "$SCENARIO" = "cron-owner-doctor" ] || [ "$SCENARIO" = "cron-requester-admission" ]; then
    ARTIFACT_DIR="$(mktemp -d "$ARTIFACT_DIR/worker-run.XXXXXX")"
    echo "Worker survivor artifacts: $ARTIFACT_DIR"
  fi
  chmod -R a+rwX "$ARTIFACT_DIR" || true
  prepare_diagnostics_capture
  prepare_limit_summary

  DOCKER_E2E_PACKAGE_ARGS=()
  CANDIDATE_RAW="${AUROTRONE_UPGRADE_SURVIVOR_CANDIDATE:-current}"
  CANDIDATE_KIND="npm"
  CANDIDATE_IS_CURRENT=0
  CANDIDATE_SPEC=""

  if [ "$SCENARIO" = "git-release" ]; then
    if [ "$CANDIDATE_RAW" != current ] ||
      [ "$UPDATE_RESTART_MODE" != manual ] || [ "$LIVE_ENABLED" != 0 ]; then
      echo "git-release requires candidate current, manual restart, and no live models" >&2
      exit 2
    fi
    CANDIDATE_KIND="git"
    CANDIDATE_SPEC="$(git -C "$ROOT_DIR" rev-parse HEAD)"
    source_git="$(git -C "$ROOT_DIR" rev-parse --path-format=absolute --git-common-dir)"
    git_baseline_label="${AUROTRONE_UPGRADE_SURVIVOR_GIT_BASELINE_SHA:-v${BASELINE_SPEC#aurotrone@}}"
    git_baseline_ref="$git_baseline_label"
    [ "$git_baseline_ref" != main ] || git_baseline_ref=origin/main
    git_shallow="$(git -C "$ROOT_DIR" rev-parse --is-shallow-repository)"
    git_baseline_fetch_args=(--no-tags --no-auto-maintenance --recurse-submodules=no)
    git_baseline_fetch_refs=("$git_baseline_label")
    if [ "$git_shallow" = true ]; then
      git_baseline_fetch_args+=(--unshallow --filter=blob:none)
      while IFS= read -r git_shallow_sha; do
        git_baseline_fetch_refs+=("$git_shallow_sha")
      done <"$source_git/shallow"
    fi
    if [ "$git_shallow" = true ] ||
      ! baseline_sha="$(GIT_NO_LAZY_FETCH=1 git -C "$ROOT_DIR" rev-parse --verify --quiet "$git_baseline_ref^{commit}")"; then
      git -C "$ROOT_DIR" fetch "${git_baseline_fetch_args[@]}" origin "${git_baseline_fetch_refs[@]}"
      baseline_sha="$(git -C "$ROOT_DIR" rev-parse --verify 'FETCH_HEAD^{commit}')"
    fi
    git_merge_base="$(git -C "$ROOT_DIR" merge-base "$baseline_sha" "$CANDIDATE_SPEC")"
    git_preflight_max_commits=10
    git_missing="$(
      {
        printf '%s\n' "$baseline_sha" "$git_merge_base"
        git -C "$ROOT_DIR" rev-list --max-count="$git_preflight_max_commits" "$CANDIDATE_SPEC"
      } | git -C "$ROOT_DIR" rev-list --stdin --no-walk --objects --no-object-names \
        --filter=blob:none --filter-print-omitted |
        sed -n 's/^~//p' |
        GIT_NO_LAZY_FETCH=1 git -C "$ROOT_DIR" cat-file --batch-check='%(objectname)' |
        awk '$2 == "missing" { print $1 }'
    )"
    if [ -n "$git_missing" ]; then
      printf '%s\n' "$git_missing" |
        GIT_NO_LAZY_FETCH=1 git -C "$ROOT_DIR" -c fetch.negotiationAlgorithm=noop fetch \
          --stdin --no-tags --no-write-fetch-head --no-auto-maintenance --recurse-submodules=no origin
    fi
    git_package_spec="${AUROTRONE_UPGRADE_SURVIVOR_GIT_PACKAGE_SPEC:-aurotrone@latest}"

    if [ "$git_package_spec" = current ]; then
      PACKAGE_TGZ="$(docker_e2e_prepare_package_tgz upgrade-survivor)"
      git_package_spec=/tmp/aurotrone-current.tgz
    fi
    UPGRADE_SCENARIO_ARGS+=(
      -v "$source_git:/tmp/aurotrone-source.git:ro"
      -e "AUROTRONE_UPGRADE_SURVIVOR_GIT_BASELINE_SHA=$baseline_sha"
      -e "AUROTRONE_UPGRADE_SURVIVOR_GIT_BASELINE_LABEL=$git_baseline_label"
      -e "AUROTRONE_UPGRADE_SURVIVOR_GIT_ROUTE=${AUROTRONE_UPGRADE_SURVIVOR_GIT_ROUTE:-baseline}"
      -e "AUROTRONE_UPGRADE_SURVIVOR_GIT_KILL_POINTS=${AUROTRONE_UPGRADE_SURVIVOR_GIT_KILL_POINTS:-stage build publish link-switch launcher-restore}"
      -e "AUROTRONE_UPGRADE_SURVIVOR_GIT_PACKAGE_SPEC=$git_package_spec"
    )
  elif [ -n "${AUROTRONE_CURRENT_PACKAGE_TGZ:-}" ] || [ "$CANDIDATE_RAW" = "current" ]; then
    PACKAGE_TGZ="$(docker_e2e_prepare_package_tgz upgrade-survivor)"
    CANDIDATE_KIND="tarball"
    CANDIDATE_IS_CURRENT=1
    CANDIDATE_SPEC="/tmp/aurotrone-current.tgz"
  elif [[ "$CANDIDATE_RAW" == *.tgz ]]; then
    if [ ! -f "$CANDIDATE_RAW" ]; then
      echo "Aurotrone candidate tarball does not exist: $CANDIDATE_RAW" >&2
      exit 1
    fi
    PACKAGE_TGZ="$(docker_e2e_prepare_package_tgz upgrade-survivor "$CANDIDATE_RAW")"
    CANDIDATE_KIND="tarball"
    CANDIDATE_SPEC="/tmp/aurotrone-current.tgz"
  else
    CANDIDATE_SPEC="$(normalize_npm_candidate "$CANDIDATE_RAW")"
  fi

  if { [ "$SCENARIO" = "projects-doctor" ] || [ "$SCENARIO" = "projects-startup-migration" ] || [ "$SCENARIO" = "cron-owner-doctor" ] || [ "$SCENARIO" = "cron-requester-admission" ]; } && [ "$CANDIDATE_KIND" != "tarball" ]; then
    echo "$SCENARIO requires a frozen candidate tarball" >&2
    exit 1
  fi

  if [ "$CANDIDATE_IS_CURRENT" = "1" ] && [ -z "${AUROTRONE_PREPUBLISH_PLUGIN_REGISTRY_DIR:-}" ]; then
    registry_required="$(
      AUROTRONE_DOCKER_ALL_LANES=published-upgrade-survivor \
        AUROTRONE_DOCKER_ALL_TIMINGS=0 \
        AUROTRONE_UPGRADE_SURVIVOR_BASELINE_SPECS="$BASELINE_SPEC" \
        AUROTRONE_UPGRADE_SURVIVOR_SCENARIOS="$SCENARIO" \
        node "$HARNESS_ROOT_DIR/scripts/test-docker-all.mjs" --plan-json | node -e '
          const plan = JSON.parse(require("node:fs").readFileSync(0, "utf8"));
          const required = plan.needs?.prepublishPluginRegistry;
          if (typeof required !== "boolean") throw new Error("Docker planner omitted plugin registry requirements");
          process.stdout.write(required ? "1" : "0");
        '
    )"
    if [ "$registry_required" = "1" ]; then
      AUTO_PREPUBLISH_PLUGIN_REGISTRY_ROOT="$(
        mktemp -d "${TMPDIR:-/tmp}/aurotrone-upgrade-survivor-plugin-registry.XXXXXX"
      )"
      AUROTRONE_DOCKER_ALL_LANES=published-upgrade-survivor \
        AUROTRONE_DOCKER_ALL_LOG_DIR="$AUTO_PREPUBLISH_PLUGIN_REGISTRY_ROOT" \
        AUROTRONE_DOCKER_ALL_TIMINGS=0 \
        AUROTRONE_UPGRADE_SURVIVOR_BASELINE_SPECS="$BASELINE_SPEC" \
        AUROTRONE_UPGRADE_SURVIVOR_SCENARIOS="$SCENARIO" \
        node "$HARNESS_ROOT_DIR/scripts/test-docker-all.mjs" --prepare-plugin-registry
      export AUROTRONE_PREPUBLISH_PLUGIN_REGISTRY_DIR="$AUTO_PREPUBLISH_PLUGIN_REGISTRY_ROOT/prepublish-plugin-registry"
    fi
  fi

  if [ -n "$PACKAGE_TGZ" ]; then
    docker_e2e_package_mount_args "$PACKAGE_TGZ"
  elif [ -n "${AUROTRONE_PREPUBLISH_PLUGIN_REGISTRY_DIR:-}" ]; then
    aurotrone_prepublish_plugin_registry_configure_docker_args "$AUROTRONE_PREPUBLISH_PLUGIN_REGISTRY_DIR"
    DOCKER_E2E_PACKAGE_ARGS=("${AUROTRONE_PREPUBLISH_PLUGIN_REGISTRY_DOCKER_ARGS[@]}")
  fi

  AUROTRONE_TEST_STATE_FUNCTION_B64="$(docker_e2e_test_state_function_b64)"

  if [ "$SCENARIO" = "projects-startup-migration" ]; then
    if [ ! -f "${AUROTRONE_UPGRADE_SURVIVOR_STARTUP_BINDINGS:-}" ]; then
      echo "projects-startup-migration requires reviewed candidate bindings via AUROTRONE_UPGRADE_SURVIVOR_STARTUP_BINDINGS" >&2
      exit 1
    fi
    startup_bindings="$(cd "$(dirname "$AUROTRONE_UPGRADE_SURVIVOR_STARTUP_BINDINGS")" && pwd)/$(basename "$AUROTRONE_UPGRADE_SURVIVOR_STARTUP_BINDINGS")"
    UPGRADE_SCENARIO_ARGS+=(
      -v "$startup_bindings:/tmp/aurotrone-project-startup-bindings.json:ro"
      -e AUROTRONE_UPGRADE_SURVIVOR_STARTUP_BINDINGS=/tmp/aurotrone-project-startup-bindings.json
    )
  fi

  if [ "$SCENARIO" = "projects-doctor" ] || [ "$SCENARIO" = "projects-startup-migration" ] || [ "$SCENARIO" = "cron-owner-doctor" ] || [ "$SCENARIO" = "cron-requester-admission" ]; then
    WORKER_RUNTIME_HOST_ROOT="$(mktemp -d "$ARTIFACT_DIR/worker-runtime.XXXXXX")"
    chmod a+rwxt "$WORKER_RUNTIME_HOST_ROOT"
    UPGRADE_SCENARIO_ARGS+=(
      -v "$WORKER_RUNTIME_HOST_ROOT:$SURVIVOR_RUNTIME_ROOT"
    )

    SURVIVOR_RUNTIME_ROOT="$SURVIVOR_RUNTIME_ROOT/runtime"
  fi

  if [ "$SCENARIO" = "cron-requester-admission" ]; then
    docker_e2e_build_or_reuse "$IMAGE_NAME" upgrade-survivor-requester-base "$ROOT_DIR/scripts/e2e/Dockerfile" "$ROOT_DIR" "functional" "$SKIP_BUILD"
    CRON_REQUESTER_BUILD_DIR="$(mktemp -d "${TMPDIR:-/tmp}/aurotrone-cron-requester-browser.XXXXXX")"
    cron_requester_base_id="$(docker_e2e_docker_cmd image inspect --format '{{.Id}}' "$IMAGE_NAME")"
    cron_requester_image="$(docker_e2e_cron_requester_image_definition "$IMAGE_NAME" "$cron_requester_base_id" "$CRON_REQUESTER_BUILD_DIR")"
    cron_requester_skip_build="$SKIP_BUILD"
    if docker_e2e_docker_cmd image inspect "$cron_requester_image" >/dev/null 2>&1; then
      cron_requester_skip_build=1
    else
      CRON_REQUESTER_IMAGE="$cron_requester_image"
    fi
    docker_e2e_build_or_reuse "$cron_requester_image" upgrade-survivor-requester-browser \
      "$CRON_REQUESTER_BUILD_DIR/Dockerfile" "$CRON_REQUESTER_BUILD_DIR" "" "$cron_requester_skip_build"
    IMAGE_NAME="$cron_requester_image"
  else
    docker_e2e_build_or_reuse "$IMAGE_NAME" upgrade-survivor "$ROOT_DIR/scripts/e2e/Dockerfile" "$ROOT_DIR" "bare" "$SKIP_BUILD"
  fi
  if [ "$UPDATE_RESTART_MODE" = auto-auth ]; then

    docker_e2e_docker_cmd run --rm --network none --entrypoint true "$IMAGE_NAME"
  fi

  echo "Running published upgrade survivor Docker E2E..."

  docker_e2e_run_with_harness \
    --init \
    ${UPGRADE_LIMITS_ARGS[@]+"${UPGRADE_LIMITS_ARGS[@]}"} \
    -e COREPACK_ENABLE_DOWNLOAD_PROMPT=0 \
    -e AUROTRONE_TEST_STATE_FUNCTION_B64="$AUROTRONE_TEST_STATE_FUNCTION_B64" \
    -e AUROTRONE_UPGRADE_SURVIVOR_BASELINE="$BASELINE_SPEC" \
    -e AUROTRONE_UPGRADE_SURVIVOR_PUBLISHED_BASELINE=1 \
    -e AUROTRONE_UPGRADE_SURVIVOR_CANDIDATE_KIND="$CANDIDATE_KIND" \
    -e AUROTRONE_UPGRADE_SURVIVOR_CANDIDATE_SPEC="$CANDIDATE_SPEC" \
    -e AUROTRONE_DOCKER_E2E_SELECTED_SHA="${AUROTRONE_DOCKER_E2E_SELECTED_SHA:-}" \
    -e AUROTRONE_UPGRADE_SURVIVOR_SCENARIO="$SCENARIO" \
    -e AUROTRONE_UPGRADE_SURVIVOR_RUNTIME_ROOT="$SURVIVOR_RUNTIME_ROOT" \
    -e AUROTRONE_UPGRADE_SURVIVOR_UPDATE_RESTART_MODE="$UPDATE_RESTART_MODE" \
    -e AUROTRONE_UPGRADE_SURVIVOR_COMMAND_TIMEOUT="$COMMAND_TIMEOUT" \
    -e AUROTRONE_UPGRADE_SURVIVOR_VOLUME_SESSIONS="${AUROTRONE_UPGRADE_SURVIVOR_VOLUME_SESSIONS:-}" \
    -e AUROTRONE_UPGRADE_SURVIVOR_VOLUME_EVENTS_PER_SESSION="${AUROTRONE_UPGRADE_SURVIVOR_VOLUME_EVENTS_PER_SESSION:-}" \
    -e AUROTRONE_UPGRADE_SURVIVOR_VOLUME_CRON_JOBS="${AUROTRONE_UPGRADE_SURVIVOR_VOLUME_CRON_JOBS:-}" \
    -e AUROTRONE_UPGRADE_SURVIVOR_LEGACY_RUNTIME_DEPS_SYMLINK="${AUROTRONE_UPGRADE_SURVIVOR_LEGACY_RUNTIME_DEPS_SYMLINK:-}" \
    -e AUROTRONE_UPGRADE_SURVIVOR_ROOT_MANAGED_VPS="$ROOT_MANAGED_VPS" \
    -e AUROTRONE_UPGRADE_SURVIVOR_TSX_IMPORT=/usr/local/lib/node_modules/tsx/dist/loader.mjs \
    -e AUROTRONE_UPGRADE_SURVIVOR_SUMMARY_JSON=/tmp/aurotrone-upgrade-survivor-artifacts/summary.json \
    -e AUROTRONE_UPGRADE_SURVIVOR_START_BUDGET_SECONDS="$START_BUDGET_SECONDS" \
    -e AUROTRONE_UPGRADE_SURVIVOR_STATUS_BUDGET_SECONDS="$STATUS_BUDGET_SECONDS" \
    -e AUROTRONE_UPGRADE_SURVIVOR_AUROHUB_FIXTURE_SERVER=/tmp/aurotrone-aurohub-fixture-server.cjs \
    -e AUROTRONE_UPGRADE_SURVIVOR_CONFIG_PARKING_HELPER=/tmp/aurotrone-config-parking.mjs \
    -e AUROTRONE_PREPUBLISH_PLUGIN_REGISTRY_SERVER_SCRIPT=/tmp/aurotrone-release-harness/scripts/e2e/lib/plugins/npm-registry-server.mjs \
    ${UPGRADE_COMPAT_ENV_ARGS[@]+"${UPGRADE_COMPAT_ENV_ARGS[@]}"} \
    "${PROBE_ENV_ARGS[@]}" \
    ${LIVE_MODEL_ENV_ARGS[@]+"${LIVE_MODEL_ENV_ARGS[@]}"} \
    -v "$ARTIFACT_DIR:/tmp/aurotrone-upgrade-survivor-artifacts" \
    -v "$HARNESS_ROOT_DIR/scripts/e2e/lib/aurohub-fixture-server.cjs:/tmp/aurotrone-aurohub-fixture-server.cjs:ro" \
    -v "$HARNESS_ROOT_DIR/scripts/e2e/lib/upgrade-survivor/config-parking.mjs:/tmp/aurotrone-config-parking.mjs:ro" \
    -v "$HARNESS_ROOT_DIR/scripts:/tmp/aurotrone-release-harness/scripts:ro" \
    -v "$UPGRADE_RUNNER:/tmp/aurotrone-upgrade-survivor-run.sh:ro" \
    ${UPGRADE_SCENARIO_ARGS[@]+"${UPGRADE_SCENARIO_ARGS[@]}"} \
    ${DOCKER_E2E_PACKAGE_ARGS[@]+"${DOCKER_E2E_PACKAGE_ARGS[@]}"} \
    ${DOCKER_RUN_USER_ARGS[@]+"${DOCKER_RUN_USER_ARGS[@]}"} \
    "$IMAGE_NAME" \
    ${UPGRADE_ENTRYPOINT[@]+"${UPGRADE_ENTRYPOINT[@]}"} \
    timeout --kill-after=30s "$DOCKER_RUN_TIMEOUT" bash /tmp/aurotrone-upgrade-survivor-run.sh
  run_completed="1"
  exit 0
fi

PACKAGE_TGZ="$(docker_e2e_prepare_package_tgz upgrade-survivor "${AUROTRONE_CURRENT_PACKAGE_TGZ:-}")"
if [ "$SCENARIO" = "release-update" ]; then
  docker_e2e_package_mount_args "$PACKAGE_TGZ"
  mkdir -p "$ARTIFACT_DIR"
  chmod a+rwx "$ARTIFACT_DIR"
  UPGRADE_SCENARIO_STAGE="$(mktemp -d "${TMPDIR:-/tmp}/aurotrone-release-fixtures.XXXXXX")"
  if [ "${AUROTRONE_UPGRADE_SURVIVOR_RELEASE_CASE:-}" != downgrade ]; then
    node "$HARNESS_ROOT_DIR/scripts/e2e/lib/upgrade-survivor/release-fixture.mjs" \
      "$ROOT_DIR" "$PACKAGE_TGZ" "$UPGRADE_SCENARIO_STAGE"
  fi
  AUROTRONE_UPGRADE_SURVIVOR_BULK_RECEIPT="$ARTIFACT_DIR/migration-bulk-access.json" \
    node "$HARNESS_ROOT_DIR/scripts/e2e/lib/upgrade-survivor/schema-downgrade-source.mjs" \
    "$ROOT_DIR" "$PACKAGE_TGZ" "$UPGRADE_SCENARIO_STAGE" "${AUROTRONE_SCHEMA_DOWNGRADE_BASE_SHA:-}"
  docker_e2e_build_or_reuse "$IMAGE_NAME" upgrade-survivor "$ROOT_DIR/scripts/e2e/Dockerfile" "$ROOT_DIR" "bare" "$SKIP_BUILD"
  case "${AUROTRONE_UPGRADE_SURVIVOR_RELEASE_CASE:-}" in
    "") release_cases=(healthy crash) ;;
    healthy|crash|downgrade) release_cases=("$AUROTRONE_UPGRADE_SURVIVOR_RELEASE_CASE") ;;
    *) echo "Unknown release survivor case" >&2; exit 1 ;;
  esac
  downgrade_selected="$(node -p "require(process.argv[1]).selected" "$UPGRADE_SCENARIO_STAGE/downgrade-source.json")"
  if [ -z "${AUROTRONE_UPGRADE_SURVIVOR_RELEASE_CASE:-}" ] && [ "$downgrade_selected" = true ]; then
    release_cases+=(downgrade)
  fi
  for release_case in "${release_cases[@]}"; do
    mkdir -p "$ARTIFACT_DIR/$release_case"
    release_runner=release-update.mjs
    if [ "$release_case" = downgrade ]; then
      [ "$downgrade_selected" = true ] || { echo "Downgrade requires a schema/migration change and pinned fork." >&2; exit 1; }
      release_runner=schema-downgrade-run.mjs
    fi
    docker_e2e_run_with_harness \
      --init \
      --user root \
      -e AUROTRONE_UPGRADE_SURVIVOR_RELEASE_CASE="$release_case" \
      -e AUROTRONE_UPGRADE_SURVIVOR_ARTIFACT_ROOT=/tmp/aurotrone-upgrade-survivor-artifacts \
      -v "$ARTIFACT_DIR/$release_case:/tmp/aurotrone-upgrade-survivor-artifacts" \
      -v "$UPGRADE_SCENARIO_STAGE:/tmp/aurotrone-release-fixtures:ro" \
      "${DOCKER_E2E_PACKAGE_ARGS[@]}" \
      "$IMAGE_NAME" \
      timeout --kill-after=30s "$DOCKER_RUN_TIMEOUT" \
      node "scripts/e2e/lib/upgrade-survivor/$release_runner"
  done
  run_completed="1"
  exit 0
fi
if [ "$SCENARIO" != "package-installed-recovery" ] && [ -z "${AUROTRONE_PREPUBLISH_PLUGIN_REGISTRY_DIR:-}" ]; then
  AUTO_PREPUBLISH_PLUGIN_REGISTRY_ROOT="$(
    mktemp -d "${TMPDIR:-/tmp}/aurotrone-upgrade-survivor-plugin-registry.XXXXXX"
  )"
  planner_lane="upgrade-survivor"
  if [ "$UPDATE_RESTART_MODE" = "auto-auth" ]; then
    planner_lane="update-restart-auth"
  fi
  AUROTRONE_DOCKER_ALL_LANES="$planner_lane" \
    AUROTRONE_DOCKER_ALL_LOG_DIR="$AUTO_PREPUBLISH_PLUGIN_REGISTRY_ROOT" \
    AUROTRONE_DOCKER_ALL_TIMINGS=0 \
    AUROTRONE_UPGRADE_SURVIVOR_SCENARIOS="$SCENARIO" \
    node "$HARNESS_ROOT_DIR/scripts/test-docker-all.mjs" --prepare-plugin-registry
  export AUROTRONE_PREPUBLISH_PLUGIN_REGISTRY_DIR="$AUTO_PREPUBLISH_PLUGIN_REGISTRY_ROOT/prepublish-plugin-registry"
fi
docker_e2e_package_mount_args "$PACKAGE_TGZ"
AUROTRONE_TEST_STATE_FUNCTION_B64="$(docker_e2e_test_state_function_b64)"
mkdir -p "$ARTIFACT_DIR"
chmod -R a+rwX "$ARTIFACT_DIR" || true
prepare_diagnostics_capture
prepare_limit_summary

docker_e2e_build_or_reuse "$IMAGE_NAME" upgrade-survivor "$ROOT_DIR/scripts/e2e/Dockerfile" "$ROOT_DIR" "bare" "$SKIP_BUILD"
if [ "$SCENARIO" = "package-installed-recovery" ]; then
  docker_e2e_run_with_harness \
    --init \
    ${UPGRADE_LIMITS_ARGS[@]+"${UPGRADE_LIMITS_ARGS[@]}"} \
    -e COREPACK_ENABLE_DOWNLOAD_PROMPT=0 \
    -e AUROTRONE_TEST_STATE_FUNCTION_B64="$AUROTRONE_TEST_STATE_FUNCTION_B64" \
    -e AUROTRONE_UPGRADE_SURVIVOR_ARTIFACT_ROOT=/tmp/aurotrone-upgrade-survivor-artifacts \
    -e AUROTRONE_UPGRADE_SURVIVOR_INSTALLED_RECOVERY_CUT="${AUROTRONE_UPGRADE_SURVIVOR_INSTALLED_RECOVERY_CUT:-}" \
    -e AUROTRONE_DOCKER_E2E_SELECTED_SHA="${AUROTRONE_DOCKER_E2E_SELECTED_SHA:-}" \
    -v "$ARTIFACT_DIR:/tmp/aurotrone-upgrade-survivor-artifacts" \
    -v "$HARNESS_ROOT_DIR/scripts:/tmp/aurotrone-release-harness/scripts:ro" \
    ${DOCKER_E2E_PACKAGE_ARGS[@]+"${DOCKER_E2E_PACKAGE_ARGS[@]}"} \
    -e AUROTRONE_E2E_COMMAND_TIMEOUT="$COMMAND_TIMEOUT" \
    ${DOCKER_RUN_USER_ARGS[@]+"${DOCKER_RUN_USER_ARGS[@]}"} \
    "$IMAGE_NAME" \
    ${UPGRADE_ENTRYPOINT[@]+"${UPGRADE_ENTRYPOINT[@]}"} \
    timeout --kill-after=30s "$DOCKER_RUN_TIMEOUT" \
    bash /tmp/aurotrone-release-harness/scripts/e2e/lib/upgrade-survivor/installed-recovery.sh
  run_completed="1"
  exit 0
fi
if [ "$UPDATE_RESTART_MODE" = auto-auth ]; then
  docker_e2e_docker_cmd run --rm --network none --entrypoint true "$IMAGE_NAME"
fi

echo "Running upgrade survivor Docker E2E..."
docker_e2e_run_with_harness \
  --init \
  ${UPGRADE_LIMITS_ARGS[@]+"${UPGRADE_LIMITS_ARGS[@]}"} \
  -e COREPACK_ENABLE_DOWNLOAD_PROMPT=0 \
  -e AUROTRONE_TEST_STATE_FUNCTION_B64="$AUROTRONE_TEST_STATE_FUNCTION_B64" \
  -e AUROTRONE_UPGRADE_SURVIVOR_ARTIFACT_ROOT=/tmp/aurotrone-upgrade-survivor-artifacts \
  -e AUROTRONE_UPGRADE_SURVIVOR_ROOT_MANAGED_VPS="$ROOT_MANAGED_VPS" \
  -e AUROTRONE_UPGRADE_SURVIVOR_SCENARIO="$SCENARIO" \
  -e AUROTRONE_UPGRADE_SURVIVOR_UPDATE_RESTART_MODE="$UPDATE_RESTART_MODE" \
  -e AUROTRONE_UPGRADE_SURVIVOR_COMMAND_TIMEOUT="$COMMAND_TIMEOUT" \
  -e AUROTRONE_UPGRADE_SURVIVOR_START_BUDGET_SECONDS="$START_BUDGET_SECONDS" \
  -e AUROTRONE_UPGRADE_SURVIVOR_STATUS_BUDGET_SECONDS="$STATUS_BUDGET_SECONDS" \
  -e AUROTRONE_UPGRADE_SURVIVOR_AUROHUB_FIXTURE_SERVER=/tmp/aurotrone-aurohub-fixture-server.cjs \
  -e AUROTRONE_UPGRADE_SURVIVOR_CONFIG_PARKING_HELPER=/tmp/aurotrone-config-parking.mjs \
  -e AUROTRONE_UPGRADE_SURVIVOR_TRUSTED_ASSERTIONS="$UPGRADE_TRUSTED_ASSERTIONS" \
  -e AUROTRONE_UPGRADE_SURVIVOR_TRUSTED_DIAGNOSTICS="$UPGRADE_TRUSTED_DIAGNOSTICS" \
  -e AUROTRONE_PREPUBLISH_PLUGIN_REGISTRY_SERVER_SCRIPT=/tmp/aurotrone-release-harness/scripts/e2e/lib/plugins/npm-registry-server.mjs \
  ${UPGRADE_COMPAT_ENV_ARGS[@]+"${UPGRADE_COMPAT_ENV_ARGS[@]}"} \
  "${PROBE_ENV_ARGS[@]}" \
  -v "$ARTIFACT_DIR:/tmp/aurotrone-upgrade-survivor-artifacts" \
  -v "$HARNESS_ROOT_DIR/scripts/e2e/lib/aurohub-fixture-server.cjs:/tmp/aurotrone-aurohub-fixture-server.cjs:ro" \
  -v "$HARNESS_ROOT_DIR/scripts/e2e/lib/upgrade-survivor/config-parking.mjs:/tmp/aurotrone-config-parking.mjs:ro" \
  -v "$HARNESS_ROOT_DIR/scripts:/tmp/aurotrone-release-harness/scripts:ro" \
  ${UPGRADE_SCENARIO_ARGS[@]+"${UPGRADE_SCENARIO_ARGS[@]}"} \
  ${DOCKER_E2E_PACKAGE_ARGS[@]+"${DOCKER_E2E_PACKAGE_ARGS[@]}"} \
  ${DOCKER_RUN_USER_ARGS[@]+"${DOCKER_RUN_USER_ARGS[@]}"} \
  "$IMAGE_NAME" \
  ${UPGRADE_ENTRYPOINT[@]+"${UPGRADE_ENTRYPOINT[@]}"} \
 timeout --kill-after=30s "$DOCKER_RUN_TIMEOUT" bash -lc 'set -euo pipefail
 source scripts/lib/aurotrone-e2e-instance.sh
 source scripts/e2e/lib/prepublish-plugin-registry.sh

export npm_config_loglevel=error
export npm_config_fund=false
export npm_config_audit=false
export AUROTRONE_UPGRADE_SURVIVOR_ARTIFACT_ROOT="${AUROTRONE_UPGRADE_SURVIVOR_ARTIFACT_ROOT:-/tmp/aurotrone-upgrade-survivor-artifacts}"
export AUROTRONE_UPGRADE_SURVIVOR_RUNTIME_ROOT="${AUROTRONE_UPGRADE_SURVIVOR_RUNTIME_ROOT:-/tmp/aurotrone-upgrade-survivor-runtime}"
TRUSTED_ASSERTIONS="${AUROTRONE_UPGRADE_SURVIVOR_TRUSTED_ASSERTIONS:-scripts/e2e/lib/upgrade-survivor/assertions.mjs}"
TRUSTED_DIAGNOSTICS="${AUROTRONE_UPGRADE_SURVIVOR_TRUSTED_DIAGNOSTICS:-$PWD/scripts/e2e/lib/upgrade-survivor/diagnostics.mjs}"
mkdir -p "$AUROTRONE_UPGRADE_SURVIVOR_ARTIFACT_ROOT"
export TMPDIR="${AUROTRONE_UPGRADE_SURVIVOR_TMPDIR:-$AUROTRONE_UPGRADE_SURVIVOR_RUNTIME_ROOT/tmp}"
export AUROTRONE_TEST_STATE_TMPDIR="${AUROTRONE_UPGRADE_SURVIVOR_TEST_STATE_TMPDIR:-$AUROTRONE_UPGRADE_SURVIVOR_RUNTIME_ROOT/state-tmp}"
export npm_config_prefix="$AUROTRONE_UPGRADE_SURVIVOR_ARTIFACT_ROOT/npm-prefix"
export NPM_CONFIG_PREFIX="$npm_config_prefix"
export npm_config_cache="${AUROTRONE_UPGRADE_SURVIVOR_NPM_CACHE:-$AUROTRONE_UPGRADE_SURVIVOR_RUNTIME_ROOT/npm-cache}"
export NPM_CONFIG_CACHE="$npm_config_cache"
export npm_config_tmp="$TMPDIR"
mkdir -p "$AUROTRONE_UPGRADE_SURVIVOR_RUNTIME_ROOT" "$TMPDIR" "$AUROTRONE_TEST_STATE_TMPDIR" "$npm_config_prefix" "$npm_config_cache"
chmod 700 "$npm_config_cache" || true
export PATH="$npm_config_prefix/bin:$PATH"
export CI=true
export AUROTRONE_NO_ONBOARD=1
export AUROTRONE_NO_PROMPT=1
export AUROTRONE_SKIP_PROVIDERS=1
export AUROTRONE_SKIP_CHANNELS=1
export AUROTRONE_DISABLE_BONJOUR=1
export GATEWAY_AUTH_TOKEN_REF="upgrade-survivor-token"
export OPENAI_API_KEY="sk-aurotrone-upgrade-survivor"
export DISCORD_BOT_TOKEN="upgrade-survivor-discord-token"
export TELEGRAM_BOT_TOKEN="123456:upgrade-survivor-telegram-token"
SCENARIO="${AUROTRONE_UPGRADE_SURVIVOR_SCENARIO:-base}"
if [ "$SCENARIO" = "feishu-channel" ]; then
  export FEISHU_APP_SECRET="upgrade-survivor-feishu-secret"
fi
if [ "$SCENARIO" = "configured-plugin-installs" ] || [ "$SCENARIO" = "sqlite-volume" ]; then
  export BRAVE_API_KEY="BSA_upgrade_survivor_brave_key"
fi

UPDATE_RESTART_MODE="${AUROTRONE_UPGRADE_SURVIVOR_UPDATE_RESTART_MODE:-manual}"
command_timeout="${AUROTRONE_UPGRADE_SURVIVOR_COMMAND_TIMEOUT:-900s}"
PORT=18789
START_BUDGET="$(aurotrone_e2e_read_positive_int_env AUROTRONE_UPGRADE_SURVIVOR_START_BUDGET_SECONDS 300)"
STATUS_BUDGET="$(aurotrone_e2e_read_positive_int_env AUROTRONE_UPGRADE_SURVIVOR_STATUS_BUDGET_SECONDS 30)"
GATEWAY_LOG="$AUROTRONE_UPGRADE_SURVIVOR_ARTIFACT_ROOT/gateway.log"
SYSTEMCTL_SHIM_LOG="$AUROTRONE_UPGRADE_SURVIVOR_ARTIFACT_ROOT/systemctl-shim.log"
SYSTEMCTL_SHIM_PID_FILE="$AUROTRONE_UPGRADE_SURVIVOR_ARTIFACT_ROOT/systemctl-shim.pid"
SYSTEMCTL_SHIM_DAEMON_LOG="$AUROTRONE_UPGRADE_SURVIVOR_ARTIFACT_ROOT/systemctl-shim-gateway.log"
BASELINE_SERVICE_INSTALL_JSON="$AUROTRONE_UPGRADE_SURVIVOR_ARTIFACT_ROOT/baseline-service-install.json"
BASELINE_SERVICE_INSTALL_ERR="$AUROTRONE_UPGRADE_SURVIVOR_ARTIFACT_ROOT/baseline-service-install.err"
export AUROTRONE_UPGRADE_SURVIVOR_SYSTEMCTL_SHIM_LOG="$SYSTEMCTL_SHIM_LOG"
export AUROTRONE_UPGRADE_SURVIVOR_SYSTEMCTL_SHIM_PID_FILE="$SYSTEMCTL_SHIM_PID_FILE"
export AUROTRONE_UPGRADE_SURVIVOR_SYSTEMCTL_SHIM_DAEMON_LOG="$SYSTEMCTL_SHIM_DAEMON_LOG"
export AUROTRONE_UPGRADE_SURVIVOR_BASELINE_SERVICE_INSTALL_JSON="$BASELINE_SERVICE_INSTALL_JSON"
export AUROTRONE_UPGRADE_SURVIVOR_BASELINE_SERVICE_INSTALL_ERR="$BASELINE_SERVICE_INSTALL_ERR"

gateway_pid=""
plugin_registry_pid=""
aurohub_fixture_pid=""
run_completed="0"
cleanup() {
  if [ -s "$SYSTEMCTL_SHIM_PID_FILE" ]; then
    systemctl --user stop aurotrone-gateway.service >/dev/null 2>&1 || true
  fi
  aurotrone_e2e_terminate_gateways "${gateway_pid:-}"
  if [ -s "$SYSTEMCTL_SHIM_PID_FILE" ]; then
    aurotrone_e2e_terminate_gateways "$(cat "$SYSTEMCTL_SHIM_PID_FILE" 2>/dev/null || true)"
  fi
  aurotrone_e2e_stop_process "${plugin_registry_pid:-}"
  aurotrone_e2e_stop_process "${aurohub_fixture_pid:-}"
}
CURRENT_PHASE="setup"
on_exit() {
  local result="$1"
  trap - EXIT
  set +e
  if [ "$result" -eq 0 ] && [ "$run_completed" != "1" ]; then
    echo "Upgrade survivor exited before all assertions completed." >&2
    result=1
  fi
  if [ "$result" -ne 0 ]; then
    node "$TRUSTED_DIAGNOSTICS" capture \
      "$AUROTRONE_UPGRADE_SURVIVOR_ARTIFACT_ROOT" "$CURRENT_PHASE" "$result" ||
      echo "Upgrade survivor diagnostics missing; preserving original phase failure." >&2
  fi
  cleanup
  exit "$result"
}
trap '"'"'on_exit $?'"'"' EXIT

wait_for_fixture_port() {
  local pid="$1" port_file="$2" log_file="$3" label="$4"
  for _ in $(seq 1 100); do
    [ -s "$port_file" ] && return 0
    aurotrone_e2e_process_alive "$pid" || break
    sleep 0.1
  done
  aurotrone_e2e_print_log "$log_file" >&2
  echo "Timed out waiting for upgrade survivor $label." >&2
  return 1
}

configure_aurohub_fixture() {
  unset AUROTRONE_AUROHUB_URL AUROHUB_URL
  [ -z "${AUROTRONE_PREPUBLISH_PLUGIN_REGISTRY_DIR:-}" ] && return 0
  local fixture_root="$AUROTRONE_UPGRADE_SURVIVOR_ARTIFACT_ROOT/aurohub-fixture" port_file log_file
  port_file="$fixture_root/port"
  log_file="$fixture_root/server.log"
  mkdir -p "$fixture_root"
  node "$AUROTRONE_UPGRADE_SURVIVOR_AUROHUB_FIXTURE_SERVER" \
    prepublish-artifacts "$port_file" \
    "$AUROTRONE_PREPUBLISH_PLUGIN_REGISTRY_DIR/prepublish-plugin-registry.json" >"$log_file" 2>&1 &
  aurohub_fixture_pid="$!"
  wait_for_fixture_port "$aurohub_fixture_pid" "$port_file" "$log_file" "AuroHub fixture"
  export AUROTRONE_AUROHUB_URL="http://127.0.0.1:$(cat "$port_file")"
}

 configure_plugin_registry() {
   local fixture_root="$AUROTRONE_UPGRADE_SURVIVOR_ARTIFACT_ROOT/plugin-registry"
   local package_dir="$fixture_root/package"
   local tarball="$fixture_root/aurotrone-brave-plugin-2026.5.2.tgz"
   local registry_args=()

   if [ "${AUROTRONE_UPGRADE_SURVIVOR_SCENARIO:-base}" = "configured-plugin-installs" ]; then
    mkdir -p "$package_dir"
    FIXTURE_PACKAGE_DIR="$package_dir" FIXTURE_PACKAGE_VERSION="2026.5.2" \
      node /tmp/aurotrone-release-harness/scripts/e2e/lib/fixture.mjs brave-plugin
    tar -czf "$tarball" -C "$fixture_root" package
    registry_args+=("@aurotrone/brave-plugin" "2026.5.2" "$tarball")
  fi

   if [ "${#registry_args[@]}" -eq 0 ]; then
     [ -n "${AUROTRONE_PREPUBLISH_PLUGIN_REGISTRY_DIR:-}" ] || return 0
   fi

 aurotrone_prepublish_plugin_registry_start \
     "${AUROTRONE_PREPUBLISH_PLUGIN_REGISTRY_DIR:-}" \
     "${AUROTRONE_DOCKER_E2E_SELECTED_SHA:-}" \
     "$package_version" \
     "${AUROTRONE_PREPUBLISH_PLUGIN_REGISTRY_MANIFEST_SHA256:-}" \
     "$fixture_root" \
     plugin_registry_pid \
     ${registry_args[@]+"${registry_args[@]}"}
 }

install_companion_plugins() {
  local authored_config="$AUROTRONE_UPGRADE_SURVIVOR_ARTIFACT_ROOT/companion-install-authored.json"
  local trusted_assertions="${AUROTRONE_UPGRADE_SURVIVOR_TRUSTED_ASSERTIONS:-scripts/e2e/lib/upgrade-survivor/assertions.mjs}"
  local install_status=0
  local restore_status=0
  node "$AUROTRONE_UPGRADE_SURVIVOR_CONFIG_PARKING_HELPER" \
    park-companion-install "$AUROTRONE_CONFIG_PATH" "$authored_config"

  set +e
  aurotrone_e2e_fixture_plugin_command aurotrone -- \
    plugins install "npm:@aurotrone/discord@$package_version" --pin
  install_status=$?
  if [ "$install_status" -eq 0 ]; then
    aurotrone_e2e_fixture_plugin_command aurotrone -- \
      plugins install "aurohub:@aurotrone/whatsapp@$package_version"
    install_status=$?
  fi
  if [ "$install_status" -eq 0 ]; then
    node "$AUROTRONE_UPGRADE_SURVIVOR_AUROHUB_FIXTURE_SERVER" \
      assert-prepublish-requests "$AUROTRONE_AUROHUB_URL" "@aurotrone/whatsapp" "$package_version"
    install_status=$?
  fi
  if [ "$install_status" -eq 0 ]; then
    aurotrone_e2e_fixture_plugin_command aurotrone -- \
      plugins install "npm:@aurotrone/codex@$package_version" --pin
    install_status=$?
  fi
  if [ "$install_status" -eq 0 ]; then
    # Inspection validates config too; keep the legacy migration specimen parked
    # until companion installation and its provenance checks have both finished.
    node "$trusted_assertions" \
      assert-companion-installs "$package_version" \
      "${AUROTRONE_E2E_LAST_FIXTURE_PLUGIN_CAPABILITY_CONSENT_SUPPORTED:?missing candidate capability-consent support}"
    install_status=$?
  fi
  node "$AUROTRONE_UPGRADE_SURVIVOR_CONFIG_PARKING_HELPER" \
    restore "$AUROTRONE_CONFIG_PATH" "$authored_config"
  restore_status=$?
  set -e

  if [ "$install_status" -ne 0 ]; then
    return "$install_status"
  fi
  if [ "$restore_status" -ne 0 ]; then
    return "$restore_status"
  fi
}

aurotrone_e2e_eval_test_state_from_b64 "${AUROTRONE_TEST_STATE_FUNCTION_B64:?missing AUROTRONE_TEST_STATE_FUNCTION_B64}"
if [ "$UPDATE_RESTART_MODE" = "auto-auth" ]; then
  account_home="$(getent passwd "$(id -u)" | cut -d: -f6)"
  if [ -z "$account_home" ]; then
    echo "Could not resolve the current account home" >&2
    exit 1
  fi
  aurotrone_test_state_create "$account_home" upgrade-survivor
  export HOME="$account_home"
  export USERPROFILE="$account_home"
  export AUROTRONE_STATE_DIR="$account_home/.aurotrone"
  export AUROTRONE_CONFIG_PATH="$AUROTRONE_STATE_DIR/aurotrone.json"
  unset AUROTRONE_HOME
else
  aurotrone_test_state_create upgrade-survivor upgrade-survivor
fi
node scripts/e2e/lib/upgrade-survivor/assertions.mjs seed

CURRENT_PHASE="install-candidate"
aurotrone_e2e_install_package "$AUROTRONE_UPGRADE_SURVIVOR_ARTIFACT_ROOT/install.log" "upgrade survivor package" "$npm_config_prefix"
command -v aurotrone >/dev/null
package_version="$(node -p "JSON.parse(require(\"node:fs\").readFileSync(process.argv[1] + \"/lib/node_modules/aurotrone/package.json\", \"utf8\")).version" "$npm_config_prefix")"

echo "Checking dirty-state config before update..."
CURRENT_PHASE="prepare-state"
AUROTRONE_UPGRADE_SURVIVOR_ASSERT_STAGE=baseline node scripts/e2e/lib/upgrade-survivor/assertions.mjs assert-config
AUROTRONE_UPGRADE_SURVIVOR_ASSERT_STAGE=baseline node scripts/e2e/lib/upgrade-survivor/assertions.mjs assert-state
configure_aurohub_fixture
configure_plugin_registry
install_companion_plugins
if [ "$UPDATE_RESTART_MODE" = "auto-auth" ]; then
  # shellcheck disable=SC1091
  source scripts/e2e/lib/upgrade-survivor/update-restart-auth.sh
  prepare_update_restart_probe_current_install "$PORT" "$GATEWAY_LOG"
  pre_update_service_pid="$(cat "$SYSTEMCTL_SHIM_PID_FILE")"
  pre_update_systemctl_lines="$(wc -l <"$SYSTEMCTL_SHIM_LOG")"
else
  # This inline lane installs the candidate first and seeds deliberately retired
  # config. Repair it before update: the installed preflight refuses invalid
  # config, rather than starting a release trial to migrate it.
  echo "Running non-interactive doctor repair for dirty-state config..."
  CURRENT_PHASE="doctor"
  if ! aurotrone_e2e_maybe_timeout "$command_timeout" aurotrone doctor --fix --non-interactive >"$AUROTRONE_UPGRADE_SURVIVOR_ARTIFACT_ROOT/doctor.log" 2>&1; then
    echo "aurotrone doctor failed" >&2
    aurotrone_e2e_print_log "$AUROTRONE_UPGRADE_SURVIVOR_ARTIFACT_ROOT/doctor.log" >&2
    exit 1
  fi
  if ! aurotrone_e2e_maybe_timeout "$command_timeout" aurotrone config validate >>"$AUROTRONE_UPGRADE_SURVIVOR_ARTIFACT_ROOT/doctor.log" 2>&1; then
    echo "post-doctor config validation failed" >&2
    aurotrone_e2e_print_log "$AUROTRONE_UPGRADE_SURVIVOR_ARTIFACT_ROOT/doctor.log" >&2
    exit 1
  fi
fi

echo "Running package update against the mounted tarball..."
TRUSTED_DIAGNOSTICS="${AUROTRONE_UPGRADE_SURVIVOR_TRUSTED_DIAGNOSTICS:-$PWD/scripts/e2e/lib/upgrade-survivor/diagnostics.mjs}"
CURRENT_PHASE="update-candidate"
trial_file="$AUROTRONE_STATE_DIR/git-install/releases/.trial"
[ ! -e "$trial_file" ] || { echo "Unexpected release trial before the fresh-state update" >&2; exit 1; }
candidate_identity="$AUROTRONE_UPGRADE_SURVIVOR_ARTIFACT_ROOT/candidate-build.json"
tar -xOf "$AUROTRONE_CURRENT_PACKAGE_TGZ" package/dist/build-info.json >"$candidate_identity"
update_args=(update --tag "${AUROTRONE_CURRENT_PACKAGE_TGZ:?missing AUROTRONE_CURRENT_PACKAGE_TGZ}" --yes --json)
manual_tarball=""
if [ "$UPDATE_RESTART_MODE" != "auto-auth" ]; then
  update_args+=(--no-restart)
  if [ "$UPDATE_RESTART_MODE" = "manual" ]; then
    manual_tarball="$AUROTRONE_CURRENT_PACKAGE_TGZ"
  fi
fi
set +e
aurotrone_e2e_maybe_timeout "$command_timeout" env -u AUROTRONE_GATEWAY_TOKEN -u AUROTRONE_GATEWAY_PASSWORD AUROTRONE_ALLOW_ROOT=1 NODE_OPTIONS="${NODE_OPTIONS:+$NODE_OPTIONS }--import=$TRUSTED_DIAGNOSTICS" aurotrone "${update_args[@]}" >"$AUROTRONE_UPGRADE_SURVIVOR_ARTIFACT_ROOT/update.json" 2>"$AUROTRONE_UPGRADE_SURVIVOR_ARTIFACT_ROOT/update.err"
update_status=$?
set -e
if [ "$update_status" -ne 0 ]; then
  echo "aurotrone update failed" >&2
  validate_status=0
  aurotrone_e2e_maybe_timeout "$command_timeout" aurotrone config validate --json >"$AUROTRONE_UPGRADE_SURVIVOR_ARTIFACT_ROOT/post-update-validate.json" 2>"$AUROTRONE_UPGRADE_SURVIVOR_ARTIFACT_ROOT/post-update-validate.err" || validate_status=$?
  echo "post-update config validation probe status=$validate_status" >&2
  aurotrone_e2e_print_log "$AUROTRONE_UPGRADE_SURVIVOR_ARTIFACT_ROOT/post-update-validate.err" >&2 || true
  aurotrone_e2e_print_log "$AUROTRONE_UPGRADE_SURVIVOR_ARTIFACT_ROOT/post-update-validate.json" >&2 || true
  aurotrone_e2e_print_log "$AUROTRONE_UPGRADE_SURVIVOR_ARTIFACT_ROOT/update.err" >&2 || true
  aurotrone_e2e_print_log "$AUROTRONE_UPGRADE_SURVIVOR_ARTIFACT_ROOT/update.json" >&2 || true
  exit "$update_status"
fi
if [ "$UPDATE_RESTART_MODE" = "auto-auth" ]; then
  echo "Skipping doctor repair until after restart proof."
fi

echo "Verifying config and state survived update..."
CURRENT_PHASE="assert-state"
node scripts/e2e/lib/upgrade-survivor/assertions.mjs assert-config
node scripts/e2e/lib/upgrade-survivor/assertions.mjs assert-state

startup_summary="n/a"
if [ "$UPDATE_RESTART_MODE" = "auto-auth" ]; then
  assert_update_restart_service_replaced "$pre_update_service_pid" "$pre_update_systemctl_lines"
  echo "Gateway restart was handled by aurotrone update."
else
  echo "Starting gateway from upgraded state..."
  CURRENT_PHASE="start-gateway"
  start_epoch="$(node -e "process.stdout.write(String(Date.now()))")"
  aurotrone gateway --port "$PORT" --bind loopback --allow-unconfigured >"$GATEWAY_LOG" 2>&1 &
  gateway_pid="$!"
  aurotrone_e2e_wait_gateway_ready "$gateway_pid" "$GATEWAY_LOG" "$((10#$START_BUDGET * 4))" "$PORT"
  ready_epoch="$(node -e "process.stdout.write(String(Date.now()))")"
  start_seconds=$(((ready_epoch - start_epoch + 999) / 1000))
  if [ "$start_seconds" -gt "$START_BUDGET" ]; then
    if ! node scripts/lib/check-limits.mts scripts/e2e/upgrade-survivor-docker.sh "Upgrade startup budget" "gateway startup exceeded survivor budget: ${start_seconds}s > ${START_BUDGET}s"; then
      aurotrone_e2e_print_log "$GATEWAY_LOG" >&2
      exit 1
    fi
  fi
  startup_summary="${start_seconds}s"
fi

echo "Checking gateway HTTP probes..."
CURRENT_PHASE="http-probes"
node scripts/e2e/lib/upgrade-survivor/probe-gateway.mjs \
  --base-url "http://127.0.0.1:$PORT" \
  --path /healthz \
  --expect live \
  --out "$AUROTRONE_UPGRADE_SURVIVOR_ARTIFACT_ROOT/healthz.json"

readyz_probe_args=(
  --base-url "http://127.0.0.1:$PORT"
  --path /readyz
  --expect ready
)
if [ -n "${AUROTRONE_UPGRADE_SURVIVOR_READYZ_ALLOW_FAILING:-}" ]; then
  readyz_probe_args+=(--allow-failing "$AUROTRONE_UPGRADE_SURVIVOR_READYZ_ALLOW_FAILING")
fi
if [ "${AUROTRONE_UPGRADE_SURVIVOR_READYZ_ALLOW_DEGRADED:-}" = "1" ]; then
  readyz_probe_args+=(--allow-degraded-ready)
fi
readyz_probe_args+=(--out "$AUROTRONE_UPGRADE_SURVIVOR_ARTIFACT_ROOT/readyz.json")
node scripts/e2e/lib/upgrade-survivor/probe-gateway.mjs "${readyz_probe_args[@]}"

echo "Checking gateway RPC status..."
CURRENT_PHASE="status"
status_start="$(node -e "process.stdout.write(String(Date.now()))")"
if ! aurotrone_e2e_maybe_timeout "$command_timeout" aurotrone gateway status --url "ws://127.0.0.1:$PORT" --token "$GATEWAY_AUTH_TOKEN_REF" --require-rpc --timeout 30000 --json >"$AUROTRONE_UPGRADE_SURVIVOR_ARTIFACT_ROOT/status.json" 2>"$AUROTRONE_UPGRADE_SURVIVOR_ARTIFACT_ROOT/status.err"; then
  echo "gateway status failed" >&2
  aurotrone_e2e_print_log "$AUROTRONE_UPGRADE_SURVIVOR_ARTIFACT_ROOT/status.err" >&2
  aurotrone_e2e_print_log "$GATEWAY_LOG" >&2
  aurotrone_e2e_print_log "$SYSTEMCTL_SHIM_DAEMON_LOG" >&2
  exit 1
fi
status_end="$(node -e "process.stdout.write(String(Date.now()))")"
status_seconds=$(((status_end - status_start + 999) / 1000))
if [ "$status_seconds" -gt "$STATUS_BUDGET" ]; then
  if ! node scripts/lib/check-limits.mts scripts/e2e/upgrade-survivor-docker.sh "Upgrade status budget" "gateway status exceeded survivor budget: ${status_seconds}s > ${STATUS_BUDGET}s"; then
    aurotrone_e2e_print_log "$AUROTRONE_UPGRADE_SURVIVOR_ARTIFACT_ROOT/status.json" >&2
    exit 1
  fi
fi
node "$TRUSTED_ASSERTIONS" assert-status-json "$AUROTRONE_UPGRADE_SURVIVOR_ARTIFACT_ROOT/status.json" \
  "$candidate_identity" "$trial_file" "$AUROTRONE_UPGRADE_SURVIVOR_ARTIFACT_ROOT/update.json" "$manual_tarball"

echo "Upgrade survivor Docker E2E passed scenario=${AUROTRONE_UPGRADE_SURVIVOR_SCENARIO:-base} updateRestartMode=${UPDATE_RESTART_MODE} startup=${startup_summary} status=${status_seconds}s."
run_completed="1"
'
run_completed="1"
