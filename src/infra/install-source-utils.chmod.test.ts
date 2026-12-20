import fs from "node:fs/promises";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useAutoCleanupTempDirTracker } from "../../test/helpers/temp-dir.js";

const resolvePreferredAurotroneTmpDirMock = vi.hoisted(() => vi.fn());

vi.mock("./tmp-aurotrone-dir.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./tmp-aurotrone-dir.js")>();
  return {
    ...actual,
    resolvePreferredAurotroneTmpDir: resolvePreferredAurotroneTmpDirMock,
  };
});

import { withInstallWorkspace } from "./install-source-utils.js";

describe("withInstallWorkspace private root", () => {
  const tempDirs = useAutoCleanupTempDirTracker(afterEach);

  it.runIf(process.platform !== "win32").each(["missing", "writable"] as const)(
    "preserves parent temp root permissions when securing a %s Aurotrone temp root",
    async (state) => {
      const mockParentRoot = tempDirs.make("aurotrone-chmod-test-");
      const mockAurotroneDir = path.join(mockParentRoot, "aurotrone");

      if (state === "writable") {
        await fs.mkdir(mockAurotroneDir);
        await fs.chmod(mockAurotroneDir, 0o777);
      }
      await fs.chmod(mockParentRoot, 0o1777);
      const canonicalAurotroneDir = path.join(await fs.realpath(mockParentRoot), "aurotrone");

      const { resolvePreferredAurotroneTmpDir } =
        await vi.importActual<typeof import("./tmp-aurotrone-dir.js")>("./tmp-aurotrone-dir.js");
      resolvePreferredAurotroneTmpDirMock.mockImplementation(() =>
        resolvePreferredAurotroneTmpDir({
          preferredDir: mockAurotroneDir,
          tmpdir: () => mockParentRoot,
          warn: vi.fn(),
        }),
      );

      let observedDir = "";
      const value = await withInstallWorkspace("aurotrone-test-", async (tmpDir) => {
        observedDir = tmpDir;
        expect(path.dirname(tmpDir)).toBe(canonicalAurotroneDir);
        expect((await fs.stat(mockAurotroneDir)).mode & 0o7777).toBe(0o700);
        expect((await fs.stat(tmpDir)).mode & 0o7777).toBe(0o700);
        await fs.writeFile(path.join(tmpDir, "marker.txt"), "ok");
        return "done";
      });

      expect(value).toBe("done");

      await expect(
        fs.stat(observedDir).then(
          () => true,
          () => false,
        ),
      ).resolves.toBe(false);

      const privateRootStat = await fs.stat(mockAurotroneDir);
      expect(privateRootStat.mode & 0o7777).toBe(0o700);

      const parentStat = await fs.stat(mockParentRoot);
      expect(parentStat.mode & 0o7777).toBe(0o1777);
    },
  );
});
