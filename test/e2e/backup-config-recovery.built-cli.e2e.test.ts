import fs from "node:fs/promises";
import path from "node:path";
import { afterEach, expect, it } from "vitest";
import { runCliProcessChild } from "../../src/cli/cli-process-child.test-helpers.js";
import { useAutoCleanupTempDirTracker } from "../helpers/temp-dir.js";

const tempDirs = useAutoCleanupTempDirTracker(afterEach);

it.each([
  ["--verify", "custom.json5"],
  ["--dry-run", "included.json5"],
])("local backup %s names the malformed file %s to copy", async (mode, filename) => {
  const home = tempDirs.make("aurotrone-backup-config-recovery-");
  const config = path.join(home, "custom.json5");
  const broken = path.join(home, filename);
  const archive = path.join(home, "backup.tar.gz");
  await fs.writeFile(config, JSON.stringify({ $include: "included.json5" }));
  await fs.writeFile(broken, "{");

  const { code, stdout, stderr } = await runCliProcessChild({
    nodeArgs: [
      path.resolve("aurotrone.mjs"),
      "backup",
      "create",
      "--only-config",
      mode,
      "--output",
      archive,
      "--json",
    ],
    cwd: home,
    env: {
      PATH: path.dirname(process.execPath),
      HOME: home,
      USERPROFILE: home,
      AUROTRONE_HOME: home,
      AUROTRONE_CONFIG_PATH: config,
      AUROTRONE_NO_RESPAWN: "1",
      NO_COLOR: "1",
    },
  });

  expect(code, stderr).toBe(1);
  for (const diagnostic of [JSON.parse(stdout).error.message, stderr]) {
    expect(diagnostic).toContain(`Copy \`${broken}\` to a private location`);
    expect(diagnostic).toContain("aurotrone config validate");
  }
  expect(await fs.readFile(broken, "utf8")).toBe("{");
  await expect(fs.stat(archive)).rejects.toMatchObject({ code: "ENOENT" });
});
