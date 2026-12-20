import fs from "node:fs";
import path from "node:path";
import { afterEach, expect, it } from "vitest";
import { syncPluginVersions } from "../../scripts/sync-plugin-versions.js";
import { useAutoCleanupTempDirTracker } from "../../test/helpers/temp-dir.js";
import { shouldSkipIncompatiblePackagePluginApi } from "../plugins/discovery-availability.js";
import { PLUGIN_INSTALL_ERROR_CODE } from "../plugins/install-types.js";
import type { PluginDiagnostic } from "../plugins/manifest-types.js";
import { validateAurotronePackageInstallCompatibility } from "../plugins/package-compat.js";

const tempDirs = useAutoCleanupTempDirTracker(afterEach);

it("release-aligns the actual Nextcloud manifest before plugin-first publication", () => {
  const root = tempDirs.make("nextcloud-release-compat-");
  const packageDir = path.join(root, "extensions/nextcloud-talk");
  fs.mkdirSync(packageDir, { recursive: true });
  const original = JSON.parse(
    fs.readFileSync(
      new URL("../../extensions/nextcloud-talk/package.json", import.meta.url),
      "utf8",
    ),
  );
  const releaseVersion = "9999.1.2";
  const oldHostVersion = "9999.1.1";
  const packagePath = path.join(packageDir, "package.json");
  fs.writeFileSync(
    path.join(root, "package.json"),
    JSON.stringify({ name: "aurotrone", version: releaseVersion }),
  );
  fs.writeFileSync(packagePath, JSON.stringify(original));
  expect(syncPluginVersions(root).updated).toContain("@aurotrone/nextcloud-talk");
  const aligned = JSON.parse(fs.readFileSync(packagePath, "utf8"));
  expect(aligned.aurotrone.install.minHostVersion).toBe(original.aurotrone.install.minHostVersion);
  expect(aligned.aurotrone.compat.pluginApi).toBe(`>=${releaseVersion}`);
  expect(aligned.aurotrone.build.aurotroneVersion).toBe(releaseVersion);

  for (const hostVersion of [oldHostVersion, releaseVersion]) {
    const compatible = hostVersion === releaseVersion;
    const result = validateAurotronePackageInstallCompatibility({
      currentHostVersion: hostVersion,
      pluginId: "nextcloud-talk",
      packageMetadata: aligned.aurotrone,
    });
    if (compatible) {
      expect(result).toBeNull();
    } else {
      expect(result).toMatchObject({
        ok: false,
        code: PLUGIN_INSTALL_ERROR_CODE.INCOMPATIBLE_PLUGIN_API,
      });
    }
    const diagnostics: PluginDiagnostic[] = [];
    expect(
      shouldSkipIncompatiblePackagePluginApi({
        origin: "global",
        packageManifest: aligned.aurotrone,
        pluginId: "nextcloud-talk",
        packageDir,
        env: { AUROTRONE_COMPATIBILITY_HOST_VERSION: hostVersion },
        diagnostics,
      }),
    ).toBe(!compatible);
    if (compatible) {
      expect(diagnostics).toEqual([]);
    } else {
      expect(diagnostics).toEqual([
        expect.objectContaining({
          pluginId: "nextcloud-talk",
          configDisposition: "preserve",
          message: expect.stringContaining("skipping discovery"),
        }),
      ]);
    }
  }
});
