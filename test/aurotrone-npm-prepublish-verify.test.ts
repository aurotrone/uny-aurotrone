import { describe, expect, it } from "vitest";
import {
  openAuroNpmPrepublishVerifyUsage,
  parseAurotroneNpmPrepublishVerifyArgs,
  usesPreparedLocalDependencyInstall,
} from "../scripts/aurotrone-npm-prepublish-verify.ts";

describe("parseAurotroneNpmPrepublishVerifyArgs", () => {
  it("supports help, optional versions, and package-manager separators", () => {
    expect(parseAurotroneNpmPrepublishVerifyArgs(["--help"])).toEqual({
      dependencyTarballPaths: [],
      help: true,
      tarballPath: "",
    });
    expect(parseAurotroneNpmPrepublishVerifyArgs(["aurotrone.tgz"])).toEqual({
      dependencyTarballPaths: [],
      help: false,
      tarballPath: "aurotrone.tgz",
    });
    expect(parseAurotroneNpmPrepublishVerifyArgs(["--", "aurotrone.tgz", "2026.3.23"])).toEqual({
      dependencyTarballPaths: [],
      expectedVersion: "2026.3.23",
      help: false,
      tarballPath: "aurotrone.tgz",
    });
  });

  it("rejects missing, option-like, and extra arguments before installing", () => {
    expect(() => parseAurotroneNpmPrepublishVerifyArgs([])).toThrow(
      openAuroNpmPrepublishVerifyUsage(),
    );
    expect(() => parseAurotroneNpmPrepublishVerifyArgs(["--tag"])).toThrow(
      "Unknown aurotrone npm prepublish verifier option: --tag",
    );
    expect(() => parseAurotroneNpmPrepublishVerifyArgs(["aurotrone.tgz", "--tag"])).toThrow(
      "Unknown aurotrone npm prepublish verifier option: --tag",
    );
    expect(
      parseAurotroneNpmPrepublishVerifyArgs(["aurotrone.tgz", "2026.3.23", "llm-core.tgz", "ai.tgz"]),
    ).toEqual({
      dependencyTarballPaths: ["llm-core.tgz", "ai.tgz"],
      expectedVersion: "2026.3.23",
      help: false,
      tarballPath: "aurotrone.tgz",
    });
    expect(() =>
      parseAurotroneNpmPrepublishVerifyArgs(["aurotrone.tgz", "2026.3.23", "--bad"]),
    ).toThrow("Invalid dependency tarball path: --bad");
  });
});

describe("usesPreparedLocalDependencyInstall", () => {
  it("uses the prepared local project only for the single AI tarball release path", () => {
    expect(usesPreparedLocalDependencyInstall(0)).toBe(false);
    expect(usesPreparedLocalDependencyInstall(1)).toBe(true);
    expect(usesPreparedLocalDependencyInstall(2)).toBe(false);
  });
});
