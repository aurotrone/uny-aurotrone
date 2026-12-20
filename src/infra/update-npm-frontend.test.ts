import fs from "node:fs/promises";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { useAutoCleanupTempDirTracker } from "../../test/helpers/temp-dir.js";
import { withEnvAsync } from "../test-utils/env.js";
import { GIT_RELEASE_LAUNCHER } from "./git-release-paths.js";
import { resolveServingPackageFrontend } from "./update-npm-frontend.js";
import { resolveNpmGlobalPrefixLayoutFromPrefix } from "./update-npm-prefix.js";

const dirs = useAutoCleanupTempDirTracker(afterEach);

// A managed release serving from <state>/git-install, with frontends that forward to its launcher.
async function resolveWithForwardingFrontends(
  managers: Array<"npm" | "bun" | "pnpm">,
  options: { pnpmLayout?: "isolated" | "direct"; pnpmForwards?: boolean } = {},
) {
  const base = dirs.make("aurotrone-package-frontend-");
  const stateDir = path.join(base, "state");
  const bunInstall = path.join(base, "bun");
  const npmPrefix = path.join(base, "npm-prefix");
  const pnpmLayout = options.pnpmLayout ?? "isolated";
  const pnpmGlobalRoot =
    pnpmLayout === "isolated"
      ? path.join(base, "pnpm", "global", "v11")
      : path.join(base, "pnpm", "global", "5", "node_modules");
  const pnpmInstall = path.join(base, "pnpm-install");
  const roots = {
    npm: path.join(resolveNpmGlobalPrefixLayoutFromPrefix(npmPrefix).globalRoot, "aurotrone"),
    bun: path.join(bunInstall, "install", "global", "node_modules", "aurotrone"),
    pnpm:
      pnpmLayout === "isolated"
        ? path.join(pnpmGlobalRoot, "abc123", "node_modules", "aurotrone")
        : path.join(pnpmGlobalRoot, "aurotrone"),
  };
  const gitInstall = path.join(stateDir, "git-install");
  const releaseRoot = path.join(gitInstall, "releases", "2026.12.11", "aurotrone");
  await fs.mkdir(releaseRoot, { recursive: true });
  await fs.symlink(
    path.join("releases", "2026.12.11", "aurotrone"),
    path.join(gitInstall, "aurotrone"),
  );
  const launcher = path.join(gitInstall, GIT_RELEASE_LAUNCHER);
  await fs.writeFile(launcher, "");
  if (pnpmLayout === "isolated") {
    await fs.mkdir(pnpmGlobalRoot, { recursive: true });
    await fs.mkdir(pnpmInstall, { recursive: true });
    await fs.writeFile(
      path.join(pnpmInstall, "package.json"),
      JSON.stringify({ dependencies: { aurotrone: "2026.12.16" } }),
    );
    await fs.symlink(pnpmInstall, path.join(pnpmGlobalRoot, "abc123"), "junction");
  }
  for (const root of Object.values(roots)) {
    await fs.mkdir(root, { recursive: true });
  }
  const otherLauncher = path.join(base, "other-launcher");
  await fs.writeFile(otherLauncher, "");
  for (const manager of managers) {
    const target = manager === "pnpm" && options.pnpmForwards === false ? otherLauncher : launcher;
    await fs.writeFile(path.join(roots[manager], ".aurotrone-launcher"), `${target}\n`);
  }
  const result = await withEnvAsync(
    { AUROTRONE_STATE_DIR: stateDir, BUN_INSTALL: bunInstall, BUN_INSTALL_GLOBAL_DIR: undefined },
    () =>
      resolveServingPackageFrontend(releaseRoot, 1000, async (argv) => ({
        code: 0,
        stdout: `${argv[0] === "pnpm" ? pnpmGlobalRoot : npmPrefix}\n`,
        stderr: "",
      })),
  );
  return { result, roots };
}

describe("resolveServingPackageFrontend", () => {
  it("finds a Bun global package that forwards to the serving release", async () => {
    const { result, roots } = await resolveWithForwardingFrontends(["bun"]);
    expect(result).toEqual({ manager: "bun", frontend: roots.bun });
  });

  it("keeps the npm global package when it forwards to the serving release", async () => {
    const { result, roots } = await resolveWithForwardingFrontends(["npm", "bun", "pnpm"]);
    expect(result).toEqual({ manager: "npm", frontend: roots.npm });
  });

  it("finds a pnpm isolated global package that forwards to the serving release", async () => {
    const { result, roots } = await resolveWithForwardingFrontends(["pnpm"]);
    expect(result).toEqual({ manager: "pnpm", frontend: roots.pnpm });
  });

  it("finds a pnpm direct global package that forwards to the serving release", async () => {
    const { result, roots } = await resolveWithForwardingFrontends(["pnpm"], {
      pnpmLayout: "direct",
    });
    expect(result).toEqual({ manager: "pnpm", frontend: roots.pnpm });
  });

  it("ignores a pnpm global package that forwards to another release", async () => {
    const { result } = await resolveWithForwardingFrontends(["pnpm"], { pnpmForwards: false });
    expect(result).toBeUndefined();
  });
});
