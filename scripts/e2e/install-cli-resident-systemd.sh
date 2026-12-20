#!/usr/bin/env bash

set -euo pipefail

driver="${1:?expected a published release with the resident updater}"
target="${2:?expected a newer published release}"
installer="$(dirname "$0")/../install-cli.sh"
state="$HOME/.aurotrone"
prefix="$HOME/private-cli"
auro="$prefix/bin/aurotrone"
unit=aurotrone-gateway.service
if [[ $(id -un) != aurotrone-e2e || -e "$prefix" || -e "$state" ||
  $(systemctl --user show "$unit" --property=LoadState --value) != not-found ]]; then
  echo 'Expected a fresh disposable aurotrone-e2e account with no Gateway.' >&2
  exit 1
fi
export PATH="$prefix/bin:$prefix/tools/node/bin:$PATH"

bash "$installer" --node-only --prefix "$state"
bash "$installer" --npm --prefix "$prefix" --version "$driver"
installed="$("$auro" --version)"
rm "$prefix/tools/node/bin/npm"
bash "$installer" --node-only --prefix "$prefix"
test "$("$auro" --version)" = "$installed"
"$auro" config set gateway.mode local
node="$state/tools/node/bin/node"
"$auro" gateway install --runtime node --runtime-path "$node"
ready() { curl -fsS --retry-connrefused --retry 12 --retry-delay 1 http://127.0.0.1:18789/readyz >/dev/null; }
ready
"$auro" update --yes --tag "$target"

resident_gateway() {
  ready
  "$auro" gateway status --json | jq -e --arg launcher "$state/git-install/aurotrone-launcher.mjs" --arg version "$target" '
    .service.loaded and (.service.command.programArguments | index($launcher) != null) and
    .service.layout.packageVersion == $version and .rpc.ok'
}
invocation() { systemctl --user show "$unit" --property=InvocationID --value; }
resident_gateway
before="$(invocation)"
test -n "$before"
bash "$installer" --json --npm --prefix "$state" --version "$target" |
  jq -cse 'map(select(.name == "gateway-service")) | last | select(.status == "skip" and .reason == "unowned")'
test "$(invocation)" = "$before"
bash "$installer" --json --npm --prefix "$prefix" --version "$target" |
  jq -cse 'map(select(.name == "gateway-service")) | last | select(.status == "ok")'
test "$(invocation)" != "$before"
resident_gateway
