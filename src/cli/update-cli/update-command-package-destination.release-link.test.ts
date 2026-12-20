import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  GIT_RELEASE_LAUNCHER,
  gitReleaseForwardingEntry,
  gitReleaseSlot,
} from "../../infra/git-release-paths.js";
import { createPackageReleasePrefixFixture } from "../../infra/package-release-slot.test-support.js";
import { createNpmTarget } from "../../infra/package-update-steps.test-support.js";
import { inspectNpmGlobalDestination } from "./update-command-package-destination.js";
import * as servicePlan from "./update-command-service-plan.js";

let dir: string;
beforeEach(() => {
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "aurotrone-destination-release-")));
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  fs.rmSync(dir, { recursive: true, force: true });
});

function serviceStarting(entrypoint: string) {
  fs.mkdirSync(path.dirname(entrypoint), { recursive: true });
  fs.writeFileSync(entrypoint, "", { flag: "a" });
  vi.spyOn(servicePlan, "isGatewayServiceManagementAllowedForUpdate").mockReturnValue(true);
  vi.spyOn(servicePlan, "readManagedGatewayServiceForUpdate").mockResolvedValue({
    command: { programArguments: ["/usr/bin/node", entrypoint, "gateway", "--port", "18789"] },
  } as never);
}

describe.skipIf(process.platform === "win32")("npm destination on a release link", () => {
  it("replaces the release in place when the service starts it by its real path", async () => {
    const fixture = createPackageReleasePrefixFixture(dir);
    const release = fixture.addRelease("r1", "2026.11.3");
    fixture.linkTo("r1");
    serviceStarting(path.join(release, "dist", "index.js"));

    const destination = await inspectNpmGlobalDestination(
      fixture.slot,
      createNpmTarget(fixture.globalRoot),
    );

    expect(destination).toMatchObject({
      kind: "owned",
      releaseBoundService: {
        releaseRoot: release,
        installTarget: { globalRoot: path.dirname(release), packageRoot: release },
      },
    });
    expect(destination.kind === "owned" && destination.releaseBoundService?.warning).toMatch(
      /in place.*gateway install --force/su,
    );
    expect(fs.readlinkSync(fixture.slot)).toBe("../../releases/r1/lib/node_modules/aurotrone");
  });

  it("admits a service that starts the package path", async () => {
    const fixture = createPackageReleasePrefixFixture(dir);
    fixture.addRelease("r1", "2026.11.3");
    fixture.linkTo("r1");
    serviceStarting(path.join(fixture.slot, "aurotrone.mjs"));

    const destination = await inspectNpmGlobalDestination(
      fixture.slot,
      createNpmTarget(fixture.globalRoot),
    );

    expect(destination).toEqual({ kind: "owned" });
  });

  it.each([
    ["this install's launcher", true],
    ["another install's launcher", false],
  ] as const)("switches back to npm when the package forwards to %s", async (_case, ours) => {
    const stateDir = path.join(dir, "state");
    vi.stubEnv("AUROTRONE_STATE_DIR", stateDir);
    const globalRoot = path.join(dir, "prefix", "lib", "node_modules");
    const packageRoot = path.join(globalRoot, "aurotrone");
    fs.mkdirSync(packageRoot, { recursive: true });
    fs.writeFileSync(path.join(packageRoot, "package.json"), '{"name":"aurotrone"}');
    const launcher = path.join(
      ours ? stateDir : path.join(dir, "other"),
      "git-install",
      GIT_RELEASE_LAUNCHER,
    );
    fs.writeFileSync(path.join(packageRoot, "aurotrone.mjs"), gitReleaseForwardingEntry(launcher));
    serviceStarting(path.join(stateDir, "git-install", GIT_RELEASE_LAUNCHER));

    const destination = await inspectNpmGlobalDestination(
      gitReleaseSlot(path.join(stateDir, "git-install")),
      createNpmTarget(globalRoot),
    );

    expect(destination.kind === "owned").toBe(ours);
  });
});
