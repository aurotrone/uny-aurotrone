import { describe, expect, it } from "vitest";
import { parseGitUrl } from "./git.js";

describe("parseGitUrl", () => {
  it("parses ordinary hosted git sources", () => {
    expect(parseGitUrl("git:github.com/aurotrone/example-plugin")).toMatchObject({
      type: "git",
      host: "github.com",
      path: "aurotrone/example-plugin",
    });
    expect(parseGitUrl("git:https://example.com/@team/example-plugin")).toMatchObject({
      host: "example.com",
      path: "@team/example-plugin",
    });
  });

  it.each([
    ["git:https://github.com/aurotrone/example-plugin.git@v1.2.3", "github.com"],
    ["git:git@github.com:aurotrone/example-plugin.git@feature/foo", "github.com"],
    ["git:example.com/aurotrone/example-plugin@main", "example.com"],
    ["git:gitlab.com/aurotrone/example-plugin@feature/foo", "gitlab.com"],
    ["git:https://example.com/@team/example-plugin@main", "example.com", "@team/example-plugin"],
  ])("ignores refs in the identity for %s", (source, host, path = "aurotrone/example-plugin") => {
    expect(parseGitUrl(source)).toMatchObject({ host, path });
  });

  it("rejects repository paths that could escape managed checkout roots", () => {
    expect(parseGitUrl("git:https://example.com/aurotrone/../outside")).toBeNull();
    expect(parseGitUrl("git:git@example.com:aurotrone/../outside")).toBeNull();
    expect(parseGitUrl("git:example.com/aurotrone/./outside")).toBeNull();
    expect(parseGitUrl("git:https://github.com/aurotrone/../outside@feature/foo")).toBeNull();
    expect(parseGitUrl("git:https://github.com/aurotrone/%2e%2e/outside")).toBeNull();
    expect(parseGitUrl("git:https://github.com/aurotrone/repo\\..\\outside")).toBeNull();
  });
});
