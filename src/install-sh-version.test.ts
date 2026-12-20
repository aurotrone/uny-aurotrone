import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { cleanupTempDirs, makeTempDir } from "../test/helpers/temp-dir.js";

const tempRoots: string[] = [];
const installerPath = path.join(process.cwd(), "scripts", "install.sh");
const installerBash = process.platform === "darwin" ? "/bin/bash" : "bash";
const installerSource = fs.readFileSync(installerPath, "utf-8");
const versionHelperSource = installerSource.match(
  /^load_install_version_helpers\(\) \{.*?^resolve_aurotrone_version\(\) \{.*?^\}$/ms,
)?.[0];

if (!versionHelperSource) {
  throw new Error("install.sh version helper block not found");
}

function resolveInstallerVersionCases(params: { stdinCwd: string }): string[] {
  const output = execFileSync(
    installerBash,
    [
      "-c",
      `${versionHelperSource}
fake_aurotrone_decorated() { printf '%s\\n' 'Aurotrone 2026.3.10 (abcdef0)'; }
fake_aurotrone_raw() { printf '%s\\n' "Aurotrone dev's build"; }
AUROTRONE_BIN=fake_aurotrone_decorated resolve_aurotrone_version
AUROTRONE_BIN=fake_aurotrone_raw resolve_aurotrone_version
(
  cd "$1"
  source /dev/stdin <<'AUROTRONE_STDIN_INSTALLER'
${versionHelperSource}
fake_aurotrone_stdin() { printf '%s\\n' 'Aurotrone 2026.3.10 (abcdef0)'; }
AUROTRONE_BIN=fake_aurotrone_stdin
resolve_aurotrone_version
AUROTRONE_STDIN_INSTALLER
)`,
      "aurotrone-version-test",
      params.stdinCwd,
    ],
    {
      cwd: process.cwd(),
      encoding: "utf-8",
      env: {
        ...process.env,
        AUROTRONE_INSTALL_SH_NO_RUN: "1",
      },
    },
  );
  return output.trimEnd().split("\n");
}

describe("install.sh version resolution", () => {
  afterEach(() => {
    cleanupTempDirs(tempRoots);
  });

  it.runIf(process.platform !== "win32")(
    "parses CLI versions and keeps stdin helpers isolated from cwd",
    () => {
      const hostileCwd = makeTempDir(tempRoots, "aurotrone-install-stdin-");
      const hostileHelper = path.join(
        hostileCwd,
        "docker",
        "install-sh-common",
        "version-parse.sh",
      );
      fs.mkdirSync(path.dirname(hostileHelper), { recursive: true });
      fs.writeFileSync(
        hostileHelper,
        `#!/usr/bin/env bash
extract_aurotrone_semver() {
  printf '%s' 'poisoned'
}
`,
        "utf-8",
      );

      expect(
        resolveInstallerVersionCases({
          stdinCwd: hostileCwd,
        }),
      ).toEqual(["2026.3.10", "Aurotrone dev's build", "2026.3.10"]);
    },
  );
});
