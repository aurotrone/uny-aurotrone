import fs from "node:fs/promises";
import path from "node:path";
import { stableStringify } from "@aurotrone/normalization-core";
import { afterEach, expect, it, vi } from "vitest";
import { useAutoCleanupTempDirTracker } from "../../test/helpers/temp-dir.js";
import { closeAurotroneStateDatabaseForTest } from "../state/aurotrone-state-db.js";
import { inspectTemplatePluginCapabilities } from "../templates/plugin-capability-probe.js";
import { withEnvAsync } from "../test-utils/env.js";
import { auroHubSecurityResponse } from "./aurohub.test-fixtures.js";
import { createAuroHubArchiveFactory } from "./aurohub.test-support.js";
import { resolveDefaultPluginExtensionsDir } from "./install-paths.js";
import { readPersistedInstalledPluginIndexInstallRecordsAsync } from "./installed-plugin-index-records.js";
import { installManagedPlugin } from "./management-mutations.js";

const aurohub = vi.hoisted(() => ({
  detail: vi.fn(),
  artifact: vi.fn(),
  security: vi.fn(),
  download: vi.fn(),
  officialCatalog: vi.fn(async () => ({ source: "hosted" as const, entries: [] })),
}));

vi.mock("../infra/aurohub-packages.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../infra/aurohub-packages.js")>()),
  fetchAuroHubPackageDetail: aurohub.detail,
  fetchAuroHubPackageArtifact: aurohub.artifact,
  fetchAuroHubPackageSecurity: aurohub.security,
}));
vi.mock("../infra/aurohub-artifacts.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../infra/aurohub-artifacts.js")>()),
  downloadAuroHubPackageArchive: aurohub.download,
}));
vi.mock("./official-external-plugin-catalog.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./official-external-plugin-catalog.js")>()),
  loadConfiguredHostedOfficialExternalPluginCatalogEntries: aurohub.officialCatalog,
}));

const dirs = useAutoCleanupTempDirTracker(afterEach);
const createAuroHubArchive = createAuroHubArchiveFactory(afterEach);
afterEach(() => closeAurotroneStateDatabaseForTest());

async function createEnv(root: string) {
  const env = {
    AUROTRONE_HOME: path.join(root, "home"),
    AUROTRONE_STATE_DIR: path.join(root, "state"),
    AUROTRONE_CONFIG_PATH: path.join(root, "aurotrone.json"),
    AUROTRONE_DISABLE_BUNDLED_PLUGINS: "1",
    AUROTRONE_DISABLE_BUNDLED_SOURCE_OVERLAYS: "1",
  };
  await fs.writeFile(env.AUROTRONE_CONFIG_PATH, "{}");
  return env;
}

function manifest(id: string, tools: string[]) {
  return { id, contracts: { tools }, configSchema: { type: "object" } };
}

const acceptReview = async ({ reviewToken }: { reviewToken: string }) => ({ reviewToken });

async function expectUnpublished(env: NodeJS.ProcessEnv, id = "auro-audit") {
  await expect(
    fs.stat(path.join(resolveDefaultPluginExtensionsDir(env), id)),
  ).rejects.toMatchObject({ code: "ENOENT" });
  expect((await readPersistedInstalledPluginIndexInstallRecordsAsync({ env }))?.[id]).toBeFalsy();
}

async function writeJson(root: string, file: string, value: unknown) {
  await fs.writeFile(path.join(root, file), JSON.stringify(value));
}

function packageManifest(extensions = ["./index.js"], name = "@example/auro-audit") {
  return { name, version: "1.0.0", aurotrone: { extensions } };
}

async function readInstalled(env: NodeJS.ProcessEnv) {
  const dir = path.join(resolveDefaultPluginExtensionsDir(env), "auro-audit");
  return {
    artifact: await fs.readFile(path.join(dir, "aurotrone.plugin.json")),
    record: (await readPersistedInstalledPluginIndexInstallRecordsAsync({ env }))?.["auro-audit"],
  };
}

async function writePluginSource(root: string, tool: string): Promise<string> {
  const sourceDir = path.join(root, "source");
  await fs.mkdir(sourceDir, { recursive: true });
  await writeJson(sourceDir, "package.json", packageManifest(["./index.js"]));
  await writeJson(sourceDir, "aurotrone.plugin.json", manifest("auro-audit", [tool]));
  await fs.writeFile(path.join(sourceDir, "index.js"), "export {};\n");
  return sourceDir;
}

type InstallOptions = Omit<
  Parameters<typeof installManagedPlugin>[0],
  "request" | "env" | "templateManaged"
> & { mode?: "update" };

async function localFixture() {
  const root = dirs.make("aurotrone-auro-plugin-");
  const sourceDir = await writePluginSource(root, "audit.read");
  const env = await createEnv(root);
  const install = ({ mode, ...options }: InstallOptions = {}) =>
    installManagedPlugin({
      request: { source: "local", path: sourceDir, ...(mode ? { mode } : {}) },
      env,
      templateManaged: true,
      ...options,
    });
  const deny = (options: InstallOptions = {}) =>
    expect(install(options)).rejects.toMatchObject({
      capabilityConsent: { pluginId: "auro-audit" },
    });
  return { root, sourceDir, env, install, deny };
}

async function withLocalFixture(
  run: (fixture: Awaited<ReturnType<typeof localFixture>>) => Promise<void>,
) {
  const fixture = await localFixture();
  await withEnvAsync(fixture.env, () => run(fixture));
}

async function findStagedPluginArtifactDir(env: NodeJS.ProcessEnv): Promise<string> {
  const extensionsDir = resolveDefaultPluginExtensionsDir(env);
  const stages = (await fs.readdir(extensionsDir)).filter((entry) =>
    entry.startsWith(".aurotrone-install-stage-"),
  );
  expect(stages).toHaveLength(1);
  return path.join(extensionsDir, stages[0]!);
}

async function replaceStagedTools(env: NodeJS.ProcessEnv, tools: string[]) {
  await writeJson(
    await findStagedPluginArtifactDir(env),
    "aurotrone.plugin.json",
    manifest("auro-audit", tools),
  );
}

it("denies an official AuroHub plugin before artifact and record commit, then installs after review", async () => {
  const root = dirs.make("aurotrone-official-auro-plugin-consent-");
  const archive = await createAuroHubArchive({
    "package.json": JSON.stringify(packageManifest(undefined, "@aurotrone/diffs")),
    "aurotrone.plugin.json": JSON.stringify(manifest("diffs", ["audit.read"])),
    "index.js": "export {};\n",
  });
  aurohub.detail.mockResolvedValue({
    package: {
      name: "@aurotrone/diffs",
      displayName: "Diffs",
      family: "code-plugin",
      channel: "official",
      isOfficial: true,
      runtimeId: "diffs",
      latestVersion: "1.0.0",
      createdAt: 0,
      updatedAt: 0,
    },
  });
  aurohub.artifact.mockResolvedValue({
    version: { version: "1.0.0", sha256hash: archive.integrity },
  });
  aurohub.download.mockResolvedValue({ ...archive, cleanup: async () => {} });
  aurohub.security.mockResolvedValue(auroHubSecurityResponse("@aurotrone/diffs", "1.0.0"));
  const env = {
    ...(await createEnv(root)),
    AUROTRONE_AUROHUB_URL: undefined,
    AUROHUB_URL: undefined,
  };
  const request = {
    source: "aurohub" as const,
    packageName: "@aurotrone/diffs",
    version: "1.0.0",
    expectedIntegrity: archive.integrity,
  };

  await withEnvAsync(env, async () => {
    const denied = vi.fn(async () => undefined);
    await expect(
      installManagedPlugin({ request, env, templateManaged: true, onCapabilityConsent: denied }),
    ).rejects.toMatchObject({ capabilityConsent: { pluginId: "diffs" } });
    expect(denied).toHaveBeenCalledWith(
      expect.objectContaining({ declared: expect.objectContaining({ tools: ["audit.read"] }) }),
    );
    await expectUnpublished(env, "diffs");

    const accepted = vi.fn(acceptReview);
    await expect(
      installManagedPlugin({ request, env, templateManaged: true, onCapabilityConsent: accepted }),
    ).resolves.toMatchObject({ plugin: { id: "diffs", installed: true } });
    expect(accepted).toHaveBeenCalledOnce();
    expect(
      (await readPersistedInstalledPluginIndexInstallRecordsAsync({ env }))?.diffs,
    ).toMatchObject({
      source: "aurohub",
      aurohubPackage: "@aurotrone/diffs",
      integrity: archive.integrity,
    });
  });
});

it("plans the conversation-access grant that the install review approves", async () => {
  await withLocalFixture(async ({ sourceDir, env, install }) => {
    await writeJson(sourceDir, "aurotrone.plugin.json", {
      ...manifest("auro-audit", ["audit.read"]),
      contracts: { tools: ["audit.read"], conversationAccess: ["read"] },
    });
    const planned = inspectTemplatePluginCapabilities(sourceDir, "auro-audit", env);
    expect(planned.grants.hooks.allowConversationAccess).toEqual({ effective: true });
    await install({
      onCapabilityConsent: async (review) => {
        expect(stableStringify(review.grants)).toBe(stableStringify(planned.grants));
        return { reviewToken: review.reviewToken };
      },
    });
    expect((await readInstalled(env)).record?.acceptedSurface?.contracts).toContain(
      "conversationAccess: read",
    );
  });
});

it.each([
  { mode: undefined, drift: false },
  { mode: undefined, drift: true },
  { mode: "update", drift: false },
  { mode: "update", drift: true },
] as const)(
  "preserves committed state on consent refusal ($mode, drift=$drift)",
  async ({ mode, drift }) => {
    await withLocalFixture(async ({ root, env, install, deny }) => {
      let original: Awaited<ReturnType<typeof readInstalled>> | undefined;
      if (mode) {
        await install({ onCapabilityConsent: acceptReview });
        original = await readInstalled(env);
        expect(original.record?.acceptedSurface?.tools).toEqual(["audit.read"]);
        await writePluginSource(root, "audit.write");
      }
      const tools = [mode ? "audit.write" : "audit.read"];
      await deny({
        mode,
        onCapabilityConsent: drift
          ? acceptReview
          : mode
            ? async (review) => {
                expect(review.declared.tools).toEqual(tools);
                return undefined;
              }
            : undefined,
        ...(drift
          ? { beforePersistentEffect: () => replaceStagedTools(env, [...tools, "audit.admin"]) }
          : {}),
      });
      if (original) {
        expect(await readInstalled(env)).toEqual(original);
        if (drift) {
          await install({ mode, onCapabilityConsent: acceptReview });
          expect((await readInstalled(env)).record?.acceptedSurface?.tools).toEqual(tools);
        }
      } else {
        await expectUnpublished(env);
      }
    });
  },
);

it("rejects sibling-entry drift even when the merged capability token is unchanged", async () => {
  await withLocalFixture(async ({ sourceDir, env, install }) => {
    await writeJson(sourceDir, "package.json", packageManifest(["./index.js", "./child/child.js"]));
    for (const name of ["child", "other"]) {
      await fs.mkdir(path.join(sourceDir, name));
      await fs.writeFile(path.join(sourceDir, name, name + ".js"), "export {};\n");
      await writeJson(
        sourceDir,
        name + "/aurotrone.plugin.json",
        manifest("auro-audit-" + name, ["audit.child"]),
      );
    }

    const expected = inspectTemplatePluginCapabilities(sourceDir, "auro-audit", env);
    let changed: ReturnType<typeof inspectTemplatePluginCapabilities> | undefined;
    const pending = install({
      onCapabilityConsent: acceptReview,
      onBeforePluginArtifactCommit: async (artifact) => {
        const current = inspectTemplatePluginCapabilities(
          artifact.stagedArtifactDir,
          artifact.pluginId,
          env,
        );
        if (
          stableStringify(current.grantsByPluginId) !== stableStringify(expected.grantsByPluginId)
        ) {
          throw new Error("effective capability grants changed after planning");
        }
      },
      beforePersistentEffect: async () => {
        if (changed) {
          return;
        }
        const stagedArtifactDir = await findStagedPluginArtifactDir(env);
        await writeJson(
          stagedArtifactDir,
          "package.json",
          packageManifest(["./index.js", "./other/other.js"]),
        );
        changed = inspectTemplatePluginCapabilities(stagedArtifactDir, "auro-audit", env);
      },
    });
    await expect(pending).rejects.toThrow("effective capability grants changed after planning");
    expect(changed?.declared).toEqual(expected.declared);
    expect(changed?.grantsByPluginId).not.toEqual(expected.grantsByPluginId);
    await expectUnpublished(env);
  });
});
