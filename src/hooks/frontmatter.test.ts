import { expectDefined } from "@aurotrone/normalization-core";
import { describe, expect, it } from "vitest";
import { parseHookFrontmatter, resolveHookManifestMetadata } from "./frontmatter.js";

function requireString(value: string | undefined, label: string): string {
  if (typeof value !== "string") {
    throw new Error(`expected ${label}`);
  }
  return value;
}

describe("resolveHookManifestMetadata", () => {
  it("returns undefined when metadata is missing", () => {
    const frontmatter = { name: "no-metadata" };
    const result = resolveHookManifestMetadata(frontmatter);
    expect(result).toBeUndefined();
  });

  it("handles install specs", () => {
    const frontmatter = {
      metadata: JSON.stringify({
        aurotrone: {
          events: ["command"],
          install: [
            { id: "bundled", kind: "bundled", label: "Bundled with Aurotrone" },
            { id: "npm", kind: "npm", package: "@aurotrone/hook" },
          ],
        },
      }),
    };

    const result = resolveHookManifestMetadata(frontmatter);
    expect(result?.install).toHaveLength(2);
    expect(expectDefined(result?.install?.[0], "result?.install?.[0] test invariant").kind).toBe(
      "bundled",
    );
    expect(expectDefined(result?.install?.[1], "result?.install?.[1] test invariant").kind).toBe(
      "npm",
    );
    expect(expectDefined(result?.install?.[1], "result?.install?.[1] test invariant").package).toBe(
      "@aurotrone/hook",
    );
  });

  it("handles os restrictions", () => {
    const frontmatter = {
      metadata: JSON.stringify({
        aurotrone: {
          events: ["command"],
          os: ["darwin", "linux"],
        },
      }),
    };

    const result = resolveHookManifestMetadata(frontmatter);
    expect(result?.os).toEqual(["darwin", "linux"]);
  });

  it("parses real session-memory HOOK.md format", () => {
    const content = `---
name: session-memory
description: "Save session context to memory when a session is reset"
homepage: https://docs.aurotrone.ai/automation/hooks#session-memory
metadata:
  {
    "aurotrone":
      {
        "emoji": "💾",
        "events": ["command:new", "command:reset", "session:auto-reset"],
        "requires": { "config": ["workspace.dir"] },
        "install": [{ "id": "bundled", "kind": "bundled", "label": "Bundled with Aurotrone" }],
      },
  }
---

# Session Memory Hook
`;

    const frontmatter = parseHookFrontmatter(content);
    expect(frontmatter.name).toBe("session-memory");
    expect(requireString(frontmatter.metadata, "session-memory metadata")).toContain(
      '"command:reset"',
    );

    const aurotrone = expectDefined(resolveHookManifestMetadata(frontmatter), "hook metadata");
    expect(aurotrone.emoji).toBe("💾");
    expect(aurotrone.events).toEqual(["command:new", "command:reset", "session:auto-reset"]);
    expect(aurotrone.requires?.config).toEqual(["workspace.dir"]);
    expect(expectDefined(aurotrone.install?.[0], "aurotrone.install?.[0] test invariant").kind).toBe(
      "bundled",
    );
  });
});
