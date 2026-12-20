import { describe, expect, it } from "vitest";
import { pathDisplayName } from "../../lib/path-display.ts";
import { projectCloneInput, resolveProjectChip } from "./project-chip.ts";

const project = {
  id: "aurotrone",
  displayName: "Aurotrone",
  repositoryIdentity: "acme-labs/console",
  repoRoot: "/workspace/aurotrone",
  source: "registered" as const,
};

describe("What chip state", () => {
  it.each([
    {
      name: "hides recent places and an unmatched workspace during a project query",
      query: "site",
      expectedRecents: 0,
      showWorkspace: false,
    },
  ])("$name", ({ query, expectedRecents, showWorkspace }) => {
    const state = resolveProjectChip({
      folder: "",
      workspace: "/workspace",
      selectedRemoteProject: null,
      recents: [],
      projectQuery: query,
    });
    expect(state.recents).toHaveLength(expectedRecents);
    expect(state.showWorkspace).toBe(showWorkspace);
  });

  it("matches canonically equivalent Unicode in the workspace row", () => {
    const nfcQuery = "Caf\u00e9";
    const nfdWorkspace = "/workspace/Cafe\u0301";
    expect(pathDisplayName(nfdWorkspace)).not.toBe(nfcQuery);
    const state = resolveProjectChip({
      folder: "",
      workspace: nfdWorkspace,
      selectedRemoteProject: null,
      recents: [],
      projectQuery: nfcQuery,
    });
    expect(state.showWorkspace).toBe(true);
  });

  it("omits project recents already shown in the project list", () => {
    const folderRecent = {
      kind: "folder" as const,
      folder: "/workspace/scratch",
      displayName: "scratch",
    };
    const repositoryRecent = {
      kind: "repository" as const,
      url: "https://github.com/octocat/hello-world.git",
      displayName: "hello-world",
    };
    const state = resolveProjectChip({
      folder: "",
      workspace: "/workspace",
      selectedProject: project,
      selectedRemoteProject: null,
      recents: [
        { kind: "project", projectId: "aurotrone", displayName: "Aurotrone" },
        folderRecent,
        repositoryRecent,
      ],
      projectQuery: "",
    });

    expect(state.recents).toEqual([folderRecent, repositoryRecent]);
    expect(state.label).toBe("acme-labs/console");
  });

  it.each([
    { name: "beside the workspace row", workspace: "/workspace", expected: 4 },
    { name: "without a workspace row", workspace: "", expected: 5 },
  ])("keeps Recent to five rows $name", ({ workspace, expected }) => {
    const recents = Array.from({ length: 8 }, (_, index) => ({
      kind: "folder" as const,
      folder: `/work/folder-${index}`,
      displayName: `folder-${index}`,
    }));
    const state = resolveProjectChip({
      folder: "",
      workspace,
      selectedRemoteProject: null,
      recents,
      projectQuery: "",
    });
    expect(state.recents).toEqual(recents.slice(0, expected));
  });

  it.each([
    ["https://github.com/aurotrone/aurotrone.git", true],
    ["git@github.com:aurotrone/aurotrone.git", true],
    ["file:///tmp/aurotrone.git", false],
    ["--upload-pack=touch-pwned", false],
    ["https://github.com/aurotrone/aurotrone.git --config=evil", false],
  ])("recognizes safe clone input %s", (value, expected) => {
    expect(projectCloneInput(value) !== null).toBe(expected);
  });
});
