import { mkdir, readFile, realpath, rename, symlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { useAutoCleanupTempDirTracker } from "../../test/helpers/temp-dir.js";
import { readVerifiedArtifactSource } from "./aurohub-source-artifact.js";
import { buildTemplateProject } from "./project-build.js";
import { validateTemplateProject } from "./project.js";
import { readTemplateManifestFile } from "./reader.js";

const dirs = useAutoCleanupTempDirTracker(afterEach);
const packageName = "@fixture/published-template";
const version = "0.1.1";
const artifactSha256 = "a".repeat(64);
async function fixture(selectors: Record<string, unknown>) {
  const root = dirs.make("published-template-selector-");
  const metadata = Buffer.from(
    `${JSON.stringify({ name: packageName, version, aurotrone: selectors })}\n`,
  );
  await writeFile(join(root, "package.json"), metadata);
  await writeFile(
    join(root, "AURO.md"),
    "---\nschemaVersion: 1\nagent: { id: published-template }\n---\nPublished instructions.\n",
  );
  return {
    root,
    metadata,
    read: (selectedVersion = version) =>
      readVerifiedArtifactSource({
        sourceRoot: root,
        packageName,
        version: selectedVersion,
        artifactSha256,
        artifactByteLength: 321,
      }),
  };
}

it("rejects the obsolete aurotrone.auro selector even for a verified release", async () => {
  const f = await fixture({ auro: "AURO.md" });
  await expect(f.read()).rejects.toMatchObject({ code: "aurohub_manifest_invalid" });
  expect(await readFile(join(f.root, "package.json"))).toEqual(f.metadata);
});

it.each(["AURO.md", null])(
  "rejects a legacy key alongside the canonical selector: %s",
  async (auro) => {
    const f = await fixture({ template: "AURO.md", auro });
    await expect(f.read()).rejects.toMatchObject({ code: "aurohub_manifest_invalid" });
    expect(await validateTemplateProject(f.root)).toMatchObject({ ok: false });
    await expect(buildTemplateProject(f.root, join(f.root, "new.tgz"))).rejects.toThrow();
  },
);

it("rejects JSON Template manifests through package and direct-file admission", async () => {
  const f = await fixture({ template: "template.json" });
  const manifest = join(f.root, "template.json");
  await writeFile(manifest, JSON.stringify({ schemaVersion: 1, agent: { id: "legacy-json" } }));
  await expect(f.read()).rejects.toMatchObject({ code: "aurohub_manifest_invalid" });
  expect(await readTemplateManifestFile(f.root)).toMatchObject({ ok: false });
  expect(await readTemplateManifestFile(manifest)).toMatchObject({
    ok: false,
    diagnostics: [expect.objectContaining({ code: "unsupported_manifest_format" })],
  });
});

it("names the manifest diagnostics when a published release is invalid", async () => {
  const f = await fixture({ template: "AURO.md" });
  await writeFile(
    join(f.root, "AURO.md"),
    "---\nschemaVersion: 1\nagent: { id: published-template }\npackages: []\n---\nPublished instructions.\n",
  );
  await expect(f.read()).rejects.toMatchObject({
    code: "aurohub_manifest_invalid",
    message: expect.stringContaining("retired_template_configuration at $.packages"),
  });
});

it("names an unparsable manifest without the Gateway cache path", async () => {
  const f = await fixture({ template: "AURO.md" });
  await writeFile(
    join(f.root, "AURO.md"),
    "---\nschemaVersion: [1\n---\nPublished instructions.\n",
  );
  const error = (await f.read().catch((caught: unknown) => caught)) as Error;
  expect(error).toMatchObject({ code: "aurohub_manifest_invalid" });
  expect(error.message).toContain("AURO.md");
  expect(error.message).not.toContain(f.root);
  expect(error.message).not.toContain(await realpath(f.root));
});

it("names an unparsable manifest relative to a symlinked cache root", async () => {
  const f = await fixture({ template: "AURO.md" });
  await writeFile(
    join(f.root, "AURO.md"),
    "---\nschemaVersion: [1\n---\nPublished instructions.\n",
  );
  const base = dirs.make("published-template-link-");
  const link = join(base, "pkg");
  const real = join(base, "r", link);
  await mkdir(dirname(real), { recursive: true });
  await rename(f.root, real);
  await symlink(real, link);
  const error = (await readVerifiedArtifactSource({
    sourceRoot: link,
    packageName,
    version,
    artifactSha256,
    artifactByteLength: 321,
  }).catch((caught: unknown) => caught)) as Error;
  expect(error.message).toContain("Could not parse AURO.md");
  expect(error.message).not.toContain(base);
});

it("consumes a published canonical AURO.md at a nested package-relative path", async () => {
  const f = await fixture({ template: "nested/AURO.md" });
  await mkdir(join(f.root, "nested"));
  const manifestPath = join(f.root, "nested", "AURO.md");
  await rename(join(f.root, "AURO.md"), manifestPath);
  await expect(f.read()).resolves.toMatchObject({
    manifest: { agent: { id: "published-template" } },
    source: {
      kind: "package",
      name: packageName,
      version,
      manifestPath: await realpath(manifestPath),
      integrityKind: "artifact",
    },
  });
  expect(await readFile(join(f.root, "package.json"))).toEqual(f.metadata);
});

it("keeps current authoring canonical and preserves the exact release identity check", async () => {
  const f = await fixture({ template: "AURO.md" });
  await expect(f.read()).resolves.toMatchObject({
    source: {
      name: packageName,
      version,
      integrityKind: "artifact",
      integrity: `sha256:${artifactSha256}`,
      byteLength: 321,
    },
  });
  expect(await validateTemplateProject(f.root)).toMatchObject({ ok: true });
  await expect(f.read("0.1.2")).rejects.toMatchObject({ code: "aurohub_identity_mismatch" });
  expect(await readFile(join(f.root, "package.json"))).toEqual(f.metadata);
});
