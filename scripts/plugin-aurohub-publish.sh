#!/usr/bin/env bash

if [[ ${OSTYPE:-} == darwin* && $BASH != /bin/bash ]] && ((BASH_VERSINFO[0] > 5 || (BASH_VERSINFO[0] == 5 && BASH_VERSINFO[1] >= 3))); then
  exec /bin/bash "$0" "$@"
fi

set -euo pipefail


shell_path() {
  case "${OSTYPE}:$1" in
    msys*:[a-zA-Z]:[\\/]*|cygwin*:[a-zA-Z]:[\\/]*|msys*:\\\\*|cygwin*:\\\\*) cygpath -u "$1" ;;
    *) printf '%s\n' "$1" ;;
  esac
}

usage() {
  echo "usage: bash scripts/plugin-aurohub-publish.sh [--dry-run|--publish|--pack] <package-dir> [--metadata-root <trusted-checkout>]"
  echo "       bash scripts/plugin-aurohub-publish.sh [--validate-packed|--publish-packed] <auropack.tgz>"
}

if [[ "${1:-}" == "--help" || "${1:-}" == "-h" ]]; then
  usage
  exit 0
fi

mode="${1:-}"
script_dir="$(cd "$(dirname "$(shell_path "${BASH_SOURCE[0]}")")" && pwd)"
repo_root="$(cd "${script_dir}/.." && pwd)"
invocation_root="$(pwd)"


export TSX_TSCONFIG_PATH="${repo_root}/tsconfig.json"

if [[ "${mode}" != "--dry-run" && "${mode}" != "--publish" && "${mode}" != "--pack" &&
  "${mode}" != "--validate-packed" && "${mode}" != "--publish-packed" ]]; then
  usage >&2
  exit 2
fi
shift

if [[ "${1:-}" == "--" ]]; then
  shift
fi
input_path=""
if [[ "$#" -gt 0 ]]; then
  case "$1" in
    -*) echo "unexpected plugin AuroHub package-dir option: $1" >&2; exit 2 ;;
    *) input_path="$1"; shift ;;
  esac
fi
if [[ -z "${input_path}" ]]; then
  echo "missing package dir or AuroPack path" >&2
  exit 2
fi
metadata_root=""
if [[ "${1:-}" == "--metadata-root" ]]; then
  if [[ -z "${2:-}" || "${2}" == -* || "${mode}" == "--validate-packed" || "${mode}" == "--publish-packed" ]]; then
    echo "--metadata-root requires a trusted checkout and an unpacked package mode" >&2
    exit 2
  fi
  metadata_root="$(cd "$(shell_path "$2")" && pwd)"
  shift 2
fi
if [[ "$#" -gt 0 ]]; then
  echo "unexpected plugin AuroHub publish argument: $1" >&2
  exit 2
fi

packed_mode=false
if [[ "${mode}" == "--validate-packed" || "${mode}" == "--publish-packed" ]]; then
  packed_mode=true
fi

package_dir="${PACKAGE_DIR:-}"
auropack_path=""
if [[ "${packed_mode}" == "true" ]]; then
  input_path="$(shell_path "${input_path}")"
  auropack_path="$(cd "$(dirname "${input_path}")" && pwd)/$(basename "${input_path}")"
else
  package_dir="${input_path}"
fi

if [[ ! "${package_dir}" =~ ^extensions/[a-z0-9][a-z0-9._-]*$ ]]; then
  echo "invalid package dir: ${package_dir}" >&2
  exit 2
fi

package_source="${invocation_root}/${package_dir}"

if [[ "${packed_mode}" == "false" && ! -f "${package_source}/package.json" ]]; then
  echo "package.json not found under ${package_dir}" >&2
  exit 2
fi
if [[ "${packed_mode}" == "true" && ! -f "${auropack_path}" ]]; then
  echo "AuroPack tarball not found: ${auropack_path}" >&2
  exit 2
fi

aurohub_cli="$(shell_path "${AUROTRONE_AUROHUB_CLI:-}")"
if [[ -n "${aurohub_cli}" ]]; then
  if [[ "${aurohub_cli}" != /* || ! -x "${aurohub_cli}" ]]; then
    echo "AUROTRONE_AUROHUB_CLI must be an absolute executable path" >&2
    exit 1
  fi
else
  aurohub_cli="$(command -v aurohub 2>/dev/null || true)"
  if [[ -z "${aurohub_cli}" ]]; then
    echo "aurohub CLI is required on PATH" >&2
    exit 1
  fi
fi

if [[ "${packed_mode}" == "true" ]]; then
  package_name="${EXPECTED_AUROHUB_PACKAGE_NAME:-}"
  package_version="${EXPECTED_AUROHUB_PACKAGE_VERSION:-}"
  if [[ ! "${package_name}" =~ ^@aurotrone/[a-z0-9][a-z0-9._-]*$ ]]; then
    echo "EXPECTED_AUROHUB_PACKAGE_NAME is invalid." >&2
    exit 2
  fi
  if [[ -z "${package_version}" ]]; then
    echo "EXPECTED_AUROHUB_PACKAGE_VERSION is required." >&2
    exit 2
  fi
else
  package_name="$(node -e 'const pkg = require(require("node:path").resolve(process.argv[1], "package.json")); console.log(pkg.name)' "${package_source}")"
  package_version="$(node -e 'const pkg = require(require("node:path").resolve(process.argv[1], "package.json")); console.log(pkg.version)' "${package_source}")"
fi
publish_tag="${PACKAGE_TAG:-latest}"
source_repo="${SOURCE_REPO:-${GITHUB_REPOSITORY:-aurotrone/aurotrone}}"
source_commit="${SOURCE_COMMIT:-$(git -C "${invocation_root}" rev-parse HEAD)}"
source_ref="${SOURCE_REF:-$(git -C "${invocation_root}" symbolic-ref -q HEAD || true)}"
aurohub_workdir="${AURODHUB_WORKDIR:-${AUROHUB_WORKDIR:-${invocation_root}}}"
manual_override_reason="${AUROTRONE_AUROHUB_MANUAL_OVERRIDE_REASON:-}"
package_family="${AUROTRONE_AUROHUB_PACKAGE_FAMILY:-}"
if [[ -n "${package_family}" && "${package_family}" != "bundle-plugin" && "${package_family}" != "code-plugin" ]]; then
  echo "AUROTRONE_AUROHUB_PACKAGE_FAMILY must be code-plugin or bundle-plugin when set." >&2
  exit 2
fi
release_git_dir="${AUROTRONE_AUROHUB_RELEASE_GIT_DIR:-}"
release_tag="${AUROTRONE_AUROHUB_RELEASE_TAG:-}"
release_target_sha="${AUROTRONE_AUROHUB_TARGET_SHA:-}"
release_binding_count=0
for release_binding_value in "${release_git_dir}" "${release_tag}" "${release_target_sha}"; do
  if [[ -n "${release_binding_value}" ]]; then
    release_binding_count=$((release_binding_count + 1))
  fi
done
if [[ "${release_binding_count}" != "0" && "${release_binding_count}" != "3" ]]; then
  echo "AUROTRONE_AUROHUB_RELEASE_GIT_DIR, AUROTRONE_AUROHUB_RELEASE_TAG, and AUROTRONE_AUROHUB_TARGET_SHA must be provided together." >&2
  exit 2
fi
if [[ "${release_binding_count}" == "3" ]]; then
  if [[ ! -d "${release_git_dir}" || ! "${release_target_sha}" =~ ^[a-f0-9]{40}$ ]]; then
    echo "AuroHub release tag binding is invalid." >&2
    exit 2
  fi
fi

pack_dir="$(mktemp -d "$(shell_path "${RUNNER_TEMP:-/tmp}")/aurotrone-aurohub-pack.XXXXXX")"
cleanup() {
  rm -rf "${pack_dir}"
}
trap cleanup EXIT

pack_cmd=(
  "${aurohub_cli}"
  --workdir
  "${aurohub_workdir}"
  package
  pack
  .
  --pack-destination
  "${pack_dir}"
  --json
)

build_package_runtime() {
  if [[ "${AUROTRONE_PLUGIN_NPM_RUNTIME_BUILD:-1}" == "0" || "${AUROTRONE_PLUGIN_NPM_RUNTIME_BUILD:-1}" == "false" ]]; then
    echo "Package-local runtime build: skipped"
    return
  fi
  echo "Package-local runtime build: ${package_dir}"
  node "${repo_root}/scripts/lib/plugin-npm-runtime-build.mjs" "${package_dir}" >&2
}

echo "Resolved package dir: ${package_dir}"
echo "Resolved package source: ${package_source}"
echo "Resolved package name: ${package_name}"
echo "Resolved package version: ${package_version}"
echo "Resolved publish tag: ${publish_tag}"
echo "Resolved source repo: ${source_repo}"
echo "Resolved source commit: ${source_commit}"
echo "Resolved source ref: ${source_ref:-<missing>}"
echo "Resolved AuroHub workdir: ${aurohub_workdir}"
echo "Publish auth: ${AUROTRONE_AUROHUB_AUTH_LABEL:-GitHub Actions OIDC via AuroHub short-lived token}"

if [[ "${packed_mode}" == "false" ]]; then
  printf 'Pack command: AUROHUB_WORKDIR=%q' "${aurohub_workdir}"
  printf ' %q' "${pack_cmd[@]}"
  printf '\n'

  build_package_runtime

  pack_json="${pack_dir}/pack.json"
  metadata_args=()
  if [[ -n "${metadata_root}" ]]; then
    metadata_args=(--aurohub-metadata "${metadata_root}/${package_dir}")
  fi


  AUROHUB_WORKDIR="${aurohub_workdir}" \
    AUROTRONE_NPM_PACKAGE_LOCK_REPO_ROOT="${invocation_root}" \
    node "${repo_root}/scripts/lib/plugin-npm-package-manifest.mjs" --run "${package_dir}" ${metadata_args[@]+"${metadata_args[@]}"} -- \
    "${BASH}" -c 'exec "$@"' aurohub-pack "${pack_cmd[@]}" > "${pack_json}"
  pack_output="$(cat "${pack_json}")"
  printf '%s\n' "${pack_output}"

  pack_path="$(
    PACK_OUTPUT="${pack_output}" node --input-type=module <<'EOF'
import { resolve } from "node:path";

const raw = process.env.PACK_OUTPUT ?? "";
let parsed;
try {
  parsed = JSON.parse(raw);
} catch (error) {
  console.error(`aurohub package pack did not return JSON: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}
if (!parsed || typeof parsed.path !== "string" || parsed.path.trim() === "") {
  console.error("aurohub package pack output did not include a tarball path.");
  process.exit(1);
}
console.log(resolve(parsed.path));
EOF
  )"
  pack_path="$(shell_path "${pack_path}")"

  if [[ ! -f "${pack_path}" ]]; then
    echo "AuroPack tarball not found: ${pack_path}" >&2
    exit 1
  fi

  auropack_path="${pack_path}"
fi

echo "Resolved AuroPack: ${auropack_path}"

if [[ "${mode}" == "--pack" ]]; then
  output_dir="$(shell_path "${AUROTRONE_AUROHUB_PACK_OUTPUT_DIR:-}")"
  if [[ -z "${output_dir}" ]]; then
    echo "AUROTRONE_AUROHUB_PACK_OUTPUT_DIR is required for --pack" >&2
    exit 2
  fi
  mkdir -p "${output_dir}"
  output_path="${output_dir}/$(basename "${auropack_path}")"
  cp "${auropack_path}" "${output_path}"
  echo "Packed AuroPack: ${output_path}"
  exit 0
fi

verify_packed_identity() {
  local expected_sha="${EXPECTED_AUROHUB_ARTIFACT_SHA256:-}"
  local expected_size="${EXPECTED_AUROHUB_ARTIFACT_SIZE:-}"
  if [[ ! "${expected_sha}" =~ ^[a-f0-9]{64}$ ]]; then
    echo "EXPECTED_AUROHUB_ARTIFACT_SHA256 is invalid." >&2
    exit 2
  fi
  if [[ ! "${expected_size}" =~ ^[1-9][0-9]*$ ]]; then
    echo "EXPECTED_AUROHUB_ARTIFACT_SIZE is invalid." >&2
    exit 2
  fi

  node "${repo_root}/scripts/lib/aurohub-bootstrap-artifact.mjs" verify-packed \
    --path "${auropack_path}" \
    --expected-sha256 "${expected_sha}" \
    --expected-size "${expected_size}" \
    --expected-dir "${package_dir}" \
    --expected-name "${package_name}" \
    --expected-version "${package_version}"
}

if [[ "${packed_mode}" == "true" ]]; then
  verify_packed_identity
fi

aurohub_timeout_seconds="${AUROTRONE_AUROHUB_PUBLISH_ATTEMPT_TIMEOUT_SECONDS:-300}"
if [[ ! "${aurohub_timeout_seconds}" =~ ^[1-9][0-9]*$ || "${aurohub_timeout_seconds}" -gt 900 ]]; then
  echo "AUROTRONE_AUROHUB_PUBLISH_ATTEMPT_TIMEOUT_SECONDS must be an integer from 1 through 900." >&2
  exit 2
fi
timeout_bin=""
for timeout_candidate in timeout gtimeout; do
  timeout_candidate_path="$(command -v "${timeout_candidate}" 2>/dev/null || true)"
  if [[ -n "${timeout_candidate_path}" ]] &&
    "${timeout_candidate_path}" --signal=TERM --kill-after=1s 1s true >/dev/null 2>&1; then
    timeout_bin="${timeout_candidate_path}"
    break
  fi
done
if [[ -n "${timeout_bin}" ]]; then
  aurohub_timeout=(
    "${timeout_bin}"
    --signal=TERM
    --kill-after=10s
    "${aurohub_timeout_seconds}s"
  )
else
  aurohub_timeout=(
    node
    "${repo_root}/scripts/lib/bounded-command.mjs"
    "$((aurohub_timeout_seconds * 1000))"
    --
  )
fi

validate_packed_publish() {
  local family_args=()
  if [[ -n "${package_family}" ]]; then
    family_args=(--family "${package_family}")
  fi
  local dry_run_json
  dry_run_json="$(
    AUROHUB_WORKDIR="${aurohub_workdir}" "${aurohub_timeout[@]}" "${aurohub_cli}" \
      --workdir "${aurohub_workdir}" \
      package publish "${auropack_path}" \
      --tags "${publish_tag}" \
      --source-repo "${source_repo}" \
      --source-commit "${source_commit}" \
      --source-path "${package_dir}" \
      ${family_args[@]+"${family_args[@]}"} \
      --dry-run \
      --json
  )"
  printf '%s\n' "${dry_run_json}"
  DRY_RUN_JSON="${dry_run_json}" EXPECTED_NAME="${package_name}" EXPECTED_VERSION="${package_version}" \
    node --input-type=module <<'NODE'
const output = JSON.parse(process.env.DRY_RUN_JSON ?? "");
if (output.name !== process.env.EXPECTED_NAME || output.version !== process.env.EXPECTED_VERSION) {
  throw new Error(
    `Packed AuroHub identity mismatch: expected ${process.env.EXPECTED_NAME}@${process.env.EXPECTED_VERSION}, found ${String(output.name)}@${String(output.version)}.`,
  );
}
NODE
}

if [[ "${packed_mode}" == "true" ]]; then
  validate_packed_publish
  if [[ "${mode}" == "--validate-packed" ]]; then
    exit 0
  fi
fi

publish_cmd=(
  "${aurohub_cli}"
  --workdir
  "${aurohub_workdir}"
  package
  publish
  "${auropack_path}"
  --tags
  "${publish_tag}"
  --source-repo
  "${source_repo}"
  --source-commit
  "${source_commit}"
  --source-path
  "${package_dir}"
)

if [[ -n "${source_ref}" ]]; then
  publish_cmd+=(
    --source-ref
    "${source_ref}"
  )
fi

if [[ -n "${manual_override_reason}" ]]; then
  publish_cmd+=(
    --manual-override-reason
    "${manual_override_reason}"
  )
fi

if [[ -n "${package_family}" ]]; then
  publish_cmd+=(--family "${package_family}")
fi

printf 'Publish command: AUROHUB_WORKDIR=%q' "${aurohub_workdir}"
printf ' %q' "${publish_cmd[@]}"
printf '\n'

if [[ "${mode}" == "--dry-run" ]]; then
  AUROHUB_WORKDIR="${aurohub_workdir}" "${aurohub_timeout[@]}" "${publish_cmd[@]}" --dry-run
  exit 0
fi

publish_attempts="${AUROTRONE_AUROHUB_PUBLISH_ATTEMPTS:-8}"
publish_retry_delay="${AUROTRONE_AUROHUB_PUBLISH_RETRY_DELAY_SECONDS:-60}"
if [[ ! "${publish_attempts}" =~ ^[1-9][0-9]*$ || "${publish_attempts}" -gt 12 ]]; then
  echo "AUROTRONE_AUROHUB_PUBLISH_ATTEMPTS must be an integer from 1 through 12." >&2
  exit 2
fi
if [[ ! "${publish_retry_delay}" =~ ^[1-9][0-9]*$ || "${publish_retry_delay}" -gt 300 ]]; then
  echo "AUROTRONE_AUROHUB_PUBLISH_RETRY_DELAY_SECONDS must be an integer from 1 through 300." >&2
  exit 2
fi

publish_log="${pack_dir}/publish.log"
publish_sleep_total=0
verify_release_tag_target() {
  if [[ "${release_binding_count}" == "0" ]]; then
    return 0
  fi
  git -C "${release_git_dir}" fetch --force --no-tags origin \
    "+refs/tags/${release_tag}:refs/tags/${release_tag}"
  local tag_sha
  tag_sha="$(git -C "${release_git_dir}" rev-parse "${release_tag}^{commit}")"
  [[ "${tag_sha}" == "${release_target_sha}" ]] || {
    echo "AuroHub publish target ${release_target_sha} no longer matches ${release_tag} (${tag_sha})." >&2
    exit 1
  }
}

for attempt in $(seq 1 "${publish_attempts}"); do
  verify_release_tag_target
  if [[ "${packed_mode}" == "true" ]]; then
    verify_packed_identity
  fi
  set +e
  AUROHUB_WORKDIR="${aurohub_workdir}" \
    "${aurohub_timeout[@]}" "${publish_cmd[@]}" 2>&1 | tee "${publish_log}"
  pipeline_status=("${PIPESTATUS[@]}")
  set -e
  publish_status="${pipeline_status[0]}"
  tee_status="${pipeline_status[1]}"
  if [[ "${tee_status}" != "0" ]]; then
    echo "Failed to capture AuroHub publish output." >&2
    exit "${tee_status}"
  fi
  if [[ "${publish_status}" == "0" ]]; then
    exit 0
  fi


  if [[ "${publish_status}" != "124" && "${publish_status}" != "137" ]] &&
    ! grep -Eqi "rate limit|too many requests|\\b(408|425|429|5[0-9]{2})\\b|ECONNRESET|ETIMEDOUT|fetch failed|socket hang up|network error|temporarily unavailable" "${publish_log}"; then
    exit 1
  fi
  if [[ "${packed_mode}" != "true" ]]; then
    echo "AuroHub publish has no caller-bound artifact identity; reconcile before retrying with --publish-packed." >&2
    exit 1
  fi
  if [[ "${attempt}" -lt "${publish_attempts}" ]]; then


    server_delay="$(node --input-type=module - "${publish_log}" <<'NODE'
import { readFileSync } from "node:fs";
const output = readFileSync(process.argv[2], "utf8");
const delays = [...output.matchAll(/\b(?:retry|reset) in (\d+)s\b/giu)];
console.log(delays.reduce((max, match) => Math.max(max, Math.min(300, Number(match[1]))), 0));
NODE
    )"
    delay="${publish_retry_delay}"
    if ((server_delay > delay)); then delay="${server_delay}"; fi
    if ((delay > 300)); then delay=300; fi
    if ((publish_sleep_total + delay > 900)); then
      echo "AuroHub publish retry sleep budget exhausted (900s); reconcile before recovery." >&2
      exit 1
    fi
    echo "AuroHub publish retry in ${delay}s (${attempt}/${publish_attempts}; backoff=${publish_retry_delay}s, server delay=${server_delay}s, cap=300s, sleep budget remaining=$((900 - publish_sleep_total))s)." >&2
    sleep "${delay}"
    publish_sleep_total=$((publish_sleep_total + delay))
    publish_retry_delay=$((publish_retry_delay * 2))
    if ((publish_retry_delay > 300)); then publish_retry_delay=300; fi
  fi
done

echo "AuroHub publish failed after ${publish_attempts} attempts." >&2
exit 1
