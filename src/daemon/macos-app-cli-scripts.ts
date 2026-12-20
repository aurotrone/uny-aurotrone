import path from "node:path";
import { shellEscapeBackslash as quote } from "../shared/shell-quote.js";

export function macosAppCliScripts(state: string, profile: string) {
  const current = path.join(state, "runtime/current");
  const packageRoot = path.join(current, "lib/node_modules/aurotrone");
  const serviceBun = path.join(state, "runtime/service/bun");
  const library = quote(path.join(current, "lib/libsqlite3.dylib"));
  const selected = path.join(state, "git-install/aurotrone/aurotrone.mjs");
  const legacy = path.join(state, "git-install/lib/node_modules/aurotrone/aurotrone.mjs");
  const releaseLauncher = path.join(state, "git-install/aurotrone-launcher.mjs");
  const signature = "#!/bin/sh\n# Aurotrone.app managed CLI (bundled runtime)\n";
  const profileLine = `export AUROTRONE_PROFILE="\${AUROTRONE_PROFILE:-${profile}}"\n`;
  const terminal = `export AUROTRONE_SQLITE_LIBRARY=${library}
exec ${quote(path.join(current, "bin/bun"))} ${quote(path.join(packageRoot, "aurotrone.mjs"))} "$@"
`;
  const service = `if [ "\${AUROTRONE_SERVICE_MARKER:-}" = aurotrone ] && [ "\${AUROTRONE_SERVICE_KIND:-gateway}" = gateway ] && [ "\${AUROTRONE_LAUNCHER_IPC:-}" = 1 ] && [ -x ${quote(serviceBun)} ] && [ -f ${quote(releaseLauncher)} ]; then
  if [ -z "\${AUROTRONE_SQLITE_LIBRARY:-}" ]; then
    export AUROTRONE_SQLITE_LIBRARY=${library}
  fi
  for entry in ${quote(selected)} ${quote(legacy)}; do
    if [ -f "$entry" ]; then
      AUROTRONE_RELEASE_LAUNCHER_FORWARDED=1 exec ${quote(serviceBun)} "$entry" "$@"
    fi
  done
fi
`;
  const legacyProfile = profile === "default" ? "" : `export AUROTRONE_PROFILE=${quote(profile)}\n`;
  return {
    packageRoot,
    serviceBun,
    releaseLauncher,
    selected,
    legacy,
    script: signature + profileLine + service + terminal,
    previous: [signature + profileLine + terminal, signature + legacyProfile + terminal],
  };
}
