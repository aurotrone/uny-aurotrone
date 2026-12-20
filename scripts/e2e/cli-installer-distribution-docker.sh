#!/usr/bin/env bash

if [[ ${OSTYPE:-} == darwin* && $BASH != /bin/bash ]] && ((BASH_VERSINFO[0] > 5 || (BASH_VERSINFO[0] == 5 && BASH_VERSINFO[1] >= 3))); then
  exec /bin/bash "$0" "$@"
fi

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
SOURCE_ROOT="${AUROTRONE_DOCKER_E2E_REPO_ROOT:-$ROOT_DIR}"
source "$ROOT_DIR/scripts/lib/docker-e2e-image.sh"

IMAGE_NAME="$(docker_e2e_resolve_image "aurotrone-cli-installer-distribution:local")"
PACKAGE_TGZ="$(
  docker_e2e_prepare_package_tgz cli-installer-distribution "${AUROTRONE_CURRENT_PACKAGE_TGZ:-}"
)"
docker_e2e_package_mount_args "$PACKAGE_TGZ"
HOSTED_PROOF_CONTAINER="aurotrone-hosted-installer-proof-$$"
SOURCE_PROOF_CONTAINER="aurotrone-source-installer-proof-$$"
SOURCE_BUNDLE="$(mktemp "${TMPDIR:-/tmp}/aurotrone-source.XXXXXX.bundle")"
SOURCE_PROOF_SCRIPT="$(mktemp "${TMPDIR:-/tmp}/aurotrone-source-proof.XXXXXX.sh")"
SOURCE_SHA="$(git -C "$SOURCE_ROOT" rev-parse HEAD)"
SOURCE_MEMORY="${AUROTRONE_CLI_INSTALLER_SOURCE_MEMORY:-16g}"
INSTALLERS_DIR=""

cleanup() {
  docker_e2e_docker_cmd rm -f \
    "$HOSTED_PROOF_CONTAINER" \
    "$SOURCE_PROOF_CONTAINER" >/dev/null 2>&1 || true
  docker_e2e_cleanup_package_tgz "$PACKAGE_TGZ"
  rm -f "$SOURCE_BUNDLE" "$SOURCE_PROOF_SCRIPT"
  [[ -z "$INSTALLERS_DIR" ]] || rm -rf "$INSTALLERS_DIR"
}
trap cleanup EXIT

git -C "$SOURCE_ROOT" bundle create "$SOURCE_BUNDLE" HEAD
cat >"$SOURCE_PROOF_SCRIPT" <<'SOURCE_PROOF'
#!/usr/bin/env bash
set -euo pipefail

test -r "$0"
test -x "$0"
command -v curl >/dev/null
git clone -q /tmp/aurotrone-source.bundle /tmp/aurotrone-source
git -C /tmp/aurotrone-source checkout -q --detach "$AUROTRONE_SOURCE_SHA"
bash /tmp/aurotrone-source/scripts/install-cli.sh \
  --install-method git \
  --git-dir /tmp/aurotrone-source \
  --version "$AUROTRONE_SOURCE_SHA" \
  --no-git-update \
  --prefix /tmp/aurotrone-prefix \
  --node-version 24.24.0 \
  --no-onboard

prefix_node=/tmp/aurotrone-prefix/tools/node/bin/node
prefix_cli=/tmp/aurotrone-prefix/bin/aurotrone
test -x "$prefix_node"
test -x "$prefix_cli"
printf -v expected_command 'exec %q %q "$@"' "$prefix_node" /tmp/aurotrone-source/dist/entry.js
grep -Fxq "$expected_command" "$prefix_cli"
export PATH="/tmp/aurotrone-prefix/bin:$PATH"
test "$(command -v aurotrone)" = "$prefix_cli"
test "$(git -C /tmp/aurotrone-source rev-parse HEAD)" = "$AUROTRONE_SOURCE_SHA"
aurotrone_version="$(aurotrone --version)"
aurotrone --help >/tmp/aurotrone-help
test -s /tmp/aurotrone-help
status_json="$(aurotrone update status --json)"
STATUS_JSON="$status_json" node -e "
  const status = JSON.parse(process.env.STATUS_JSON);
  if (status.update?.installKind !== \"git\") {
    throw new Error(\`expected git install kind, got \${status.update?.installKind}\`);
  }
"
printf "prefixNode=%s@%s\n" "$prefix_node" "$("$prefix_node" --version)"
printf "prefixAurotrone=%s@%s\n" "$prefix_cli" "$aurotrone_version"
printf "sourceHead=%s installKind=git\n" "$AUROTRONE_SOURCE_SHA"
printf "sourceOnboard=disabled\n"
touch /tmp/aurotrone-proof-ready
exec sleep infinity
SOURCE_PROOF
chmod 0555 "$SOURCE_PROOF_SCRIPT"

docker_e2e_build_or_reuse \
  "$IMAGE_NAME" \
  cli-installer-distribution \
  "$ROOT_DIR/scripts/e2e/Dockerfile" \
  "$ROOT_DIR" \
  bare

INSTALLERS_DIR="$(mktemp -d "${TMPDIR:-/tmp}/aurotrone-installers.XXXXXX")"
node "$ROOT_DIR/scripts/build-installers.mjs" "$INSTALLERS_DIR" "$SOURCE_ROOT"
echo "==> Hosted install.sh exact-candidate proof"
docker_e2e_docker_run_cmd run -d \
  --name "$HOSTED_PROOF_CONTAINER" \
  -e HOME=/tmp/aurotrone-hosted-home \
  -e AUROTRONE_NO_ONBOARD=1 \
  -e AUROTRONE_NO_PROMPT=1 \
  "${DOCKER_E2E_PACKAGE_ARGS[@]}" \
  -v "$INSTALLERS_DIR/install.sh:/tmp/install.sh:ro" \
  "$IMAGE_NAME" \
  bash -lc '
    set -euo pipefail
    mkdir -p "$HOME"
    bash /tmp/install.sh \
      --install-method npm \
      --version file:/tmp/aurotrone-current.tgz \
      --no-onboard \
      --no-prompt
    source "$HOME/.bashrc"
    hash -r
    aurotrone_path="$(command -v aurotrone)"
    test -n "$aurotrone_path"
    node_path="$(command -v node)"
    node_version="$(node --version)"
    aurotrone_version="$(aurotrone --version)"
    aurotrone --help >/tmp/aurotrone-help
    test -s /tmp/aurotrone-help
    printf "hostedNode=%s@%s\n" "$node_path" "$node_version"
    printf "hostedAurotrone=%s@%s\n" "$aurotrone_path" "$aurotrone_version"
    printf "hostedOnboard=disabled\n"
    touch /tmp/aurotrone-proof-ready
    exec sleep infinity
  ' >/dev/null


echo "==> install-cli.sh dedicated-prefix source-checkout proof"
docker_e2e_docker_run_cmd run -d \
  --name "$SOURCE_PROOF_CONTAINER" \
  --memory "$SOURCE_MEMORY" \
  -e HOME=/tmp/aurotrone-source-home \
  -e AUROTRONE_NO_ONBOARD=1 \
  -e AUROTRONE_NO_PROMPT=1 \
  -e COREPACK_ENABLE_DOWNLOAD_PROMPT=0 \
  -e "AUROTRONE_SOURCE_SHA=$SOURCE_SHA" \
  --user root \
  -v "$SOURCE_BUNDLE:/tmp/aurotrone-source.bundle:ro" \
  -v "$SOURCE_PROOF_SCRIPT:/tmp/source-proof.sh:ro" \
  "$IMAGE_NAME" \
  bash -lc '
    set -euo pipefail
    rm -f -- /node_modules
    apt-get update
    DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends curl
    rm -rf /var/lib/apt/lists/*
    command -v curl >/dev/null
    install -d -o appuser -g appuser "$HOME"
    exec runuser -u appuser -- env \
      HOME="$HOME" \
      AUROTRONE_NO_ONBOARD="$AUROTRONE_NO_ONBOARD" \
      AUROTRONE_NO_PROMPT="$AUROTRONE_NO_PROMPT" \
      COREPACK_ENABLE_DOWNLOAD_PROMPT="$COREPACK_ENABLE_DOWNLOAD_PROMPT" \
      AUROTRONE_SOURCE_SHA="$AUROTRONE_SOURCE_SHA" \
      bash /tmp/source-proof.sh
  ' >/dev/null

docker_e2e_wait_for_proof "$HOSTED_PROOF_CONTAINER" 1200
docker logs "$HOSTED_PROOF_CONTAINER"
docker_e2e_wait_for_proof "$SOURCE_PROOF_CONTAINER" 1200
docker logs "$SOURCE_PROOF_CONTAINER"
echo "CLI installer distribution proof passed."
