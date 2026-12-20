import fs from "node:fs/promises";
import path from "node:path";
import { afterEach, expect, it } from "vitest";
import { runCliProcessChild } from "../../src/cli/cli-process-child.test-helpers.js";
import { useAutoCleanupTempDirTracker } from "../helpers/temp-dir.js";

const tempDirs = useAutoCleanupTempDirTracker(afterEach);

it.each([false, true])("full reset leaves state absent (external log: %s)", async (external) => {
  const home = tempDirs.make("aurotrone-full-reset-");
  const state = path.join(home, ".aurotrone");
  await fs.mkdir(state);
  const log = path.join(home, "reset.log");
  await fs.writeFile(
    path.join(state, "aurotrone.json"),
    JSON.stringify(external ? { logging: { file: log } } : {}),
  );
  const result = await runCliProcessChild({
    nodeArgs: [
      path.resolve("aurotrone.mjs"),
      "reset",
      "--scope",
      "full",
      "--yes",
      "--non-interactive",
    ],
    cwd: home,
    env: { HOME: home, USERPROFILE: home, AUROTRONE_HOME: home, AUROTRONE_NIX_MODE: "1" },
  });
  expect(result.code, result.stderr).toBe(0);
  expect(result.stdout).toContain("Next:");
  await expect(fs.stat(state)).rejects.toMatchObject({ code: "ENOENT" });
  if (external) {
    expect(await fs.readFile(log, "utf8")).toContain("Next:");
  }
});
