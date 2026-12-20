import fs from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { releaseUpdateCommandPreflightForHandoff } from "../cli/update-cli/update-command-executor.js";
import * as installMetadata from "../infra/install-source-utils.js";
import * as auroPackageLease from "../state/auro-package-lifecycle-lease.js";
import { createAurotroneStateLeaseCleanup } from "../state/aurotrone-state-lease-cleanup.js";
import * as aurohub from "./aurohub.js";
import {
  attachPluginInstallTransaction,
  requestDeferredPluginInstall,
  settlePluginInstallTransactions,
  type PluginInstallTransaction,
} from "./install-transaction.js";
import * as installer from "./install.js";
import * as officialInstallRecords from "./official-external-install-records.js";
import * as catalog from "./official-external-plugin-catalog.js";
import { installableEntry } from "./official-external-plugin-catalog.test-support.js";
import {
  withPluginLifecycleLease,
  withPluginLifecycleLeaseAsync,
} from "./plugin-lifecycle-lease.js";
import { auditDeclaredAurotroneHostDependency } from "./plugin-peer-link.js";
import * as peerLinks from "./plugin-peer-link.js";
import { writeArtifacts } from "./public-surface.test-support.js";
import {
  acceptCapabilities,
  withUpdater,
  useUpdateControl,
  withPluginState,
  singleInstallConfig,
} from "./update-authority.test-support.js";
import { updateNpmInstalledPlugins } from "./update-installed.js";

// mock-isolation: beta-channel tag selection reads AuroHub; offline keeps the @beta attempt.
vi.mock("../infra/aurohub-packages.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../infra/aurohub-packages.js")>()),
  fetchAuroHubPackageDetail: async () => {
    throw new Error("offline");
  },
}));

afterEach(() => {
  vi.restoreAllMocks();
  syncBuiltinESMExports();
});

describe("plugin update authority", () => {
  it.each([
    [undefined, "@aurotrone/acpx", true],
    ["@aurotrone/acpx@beta", "@aurotrone/acpx", true],
    ["@vendor/acpx-fork", "@vendor/acpx-fork", false],
  ] as const)(
    "reuses admitted official identity for npm override %s to %s (trusted=%s)",
    async (specOverride, packageName, trusted) => {
      await withPluginState("plugin-update-official-identity", async (state) => {
        const installPath = state.statePath("extensions", "acpx");
        await state.writeJson("extensions/acpx/package.json", {
          name: "@aurotrone/acpx",
          version: "1.0.0",
        });
        const stagedArtifactDir = state.path("stage");
        writeArtifacts(stagedArtifactDir, {
          "package.json": {
            name: packageName,
            version: "1.0.1",
            aurotrone: { extensions: ["./index.js"] },
          },
          "index.js": "export default function register() {}\n",
          "aurotrone.plugin.json": { id: "acpx", configSchema: { type: "object" } },
        });
        vi.spyOn(installMetadata, "resolveNpmSpecMetadata").mockResolvedValue({
          ok: true,
          metadata: { name: packageName, version: "1.0.1" },
        });
        const resolveOfficial = vi.spyOn(
          officialInstallRecords,
          "resolveTrustedSourceLinkedOfficialNpmInstall",
        );
        const install = vi
          .spyOn(installer, "installPluginFromNpmSpec")
          .mockImplementationOnce(async (options) => {
            await options.onBeforePluginArtifactCommit?.({
              pluginId: "acpx",
              stagedArtifactDir,
              currentArtifactDir: installPath,
              mode: "update",
            });
            return {
              ok: true,
              pluginId: "acpx",
              targetDir: installPath,
              version: "1.0.1",
              extensions: ["index.js"],
            };
          });

        const result = await updateNpmInstalledPlugins({
          config: singleInstallConfig("acpx", {
            source: "npm",
            spec: "@aurotrone/acpx",
            installPath,
          }),
          ...(specOverride ? { specOverrides: { acpx: specOverride } } : {}),
          onCapabilityConsent: acceptCapabilities,
        });

        expect(resolveOfficial).toHaveBeenCalledOnce();
        expect(install).toHaveBeenCalledExactlyOnceWith(
          expect.objectContaining({
            spec: specOverride ?? "@aurotrone/acpx",
            trustedSourceLinkedOfficialInstall: trusted,
          }),
        );
        expect(result.outcomes).toEqual([
          expect.objectContaining({ pluginId: "acpx", status: "updated", nextVersion: "1.0.1" }),
        ]);
      });
    },
  );

  it.each([false, true])(
    "leaves failed peer-link repair rollback with its owner (deferred=%s)",
    async (deferred) => {
      await withPluginState("plugin-update-rollback-owner", async (state) => {
        const installPath = state.statePath("extensions", "demo");
        const stagedArtifactDir = state.path("stage");
        writeArtifacts(stagedArtifactDir, {
          "package.json": {
            name: "demo",
            version: "1.2.4",
            aurotrone: { extensions: ["./index.js"] },
          },
          "index.js": "export default function register() {}\n",
          "aurotrone.plugin.json": { id: "demo", configSchema: { type: "object" } },
        });
        const peerError = new Error("Cannot repair Aurotrone peer link");
        const rollbackError = new Error("Cannot restore plugin backup");
        const transaction = {
          commit: vi.fn(async () => {}),
          rollback: vi.fn(async () => {
            throw rollbackError;
          }),
        };
        const install = vi
          .spyOn(installer, "installPluginFromNpmSpec")
          .mockImplementationOnce(async (options) => {
            await options.onBeforePluginArtifactCommit?.({
              pluginId: "demo",
              stagedArtifactDir,
              currentArtifactDir: installPath,
              mode: "update",
            });
            return attachPluginInstallTransaction(
              {
                ok: true,
                pluginId: "demo",
                targetDir: installPath,
                version: "1.2.4",
                extensions: ["index.js"],
              },
              transaction,
            );
          });
        const repair = vi
          .spyOn(peerLinks, "repairInstalledAurotroneHostLinks")
          .mockRejectedValueOnce(peerError);
        const params = {
          config: singleInstallConfig("demo", { source: "npm", spec: "demo@1.2.4", installPath }),
          onCapabilityConsent: acceptCapabilities,
        };
        await withPluginLifecycleLeaseAsync({}, async (lease) => {
          const transactions: PluginInstallTransaction[] = [];
          const owned = deferred
            ? requestDeferredPluginInstall(
                params,
                transactions,
                () => lease.assertCurrent(),
                () => lease.assertOwned(),
              )
            : params;
          let failure: unknown = await updateNpmInstalledPlugins(owned).catch(
            (error: unknown) => error,
          );
          expect(install).toHaveBeenCalledOnce();
          expect(repair).toHaveBeenCalledOnce();
          if (deferred) {
            expect(failure).toBe(peerError);
            expect(transaction.rollback).not.toHaveBeenCalled();
            failure = await settlePluginInstallTransactions(
              transactions,
              "rollback",
              { error: failure },
              () => lease.assertOwned(),
            ).catch((error: unknown) => error);
          }
          expect(failure).toBeInstanceOf(AggregateError);
          expect(failure).toMatchObject({ cause: peerError, errors: [peerError, rollbackError] });
          expect(transaction.rollback).toHaveBeenCalledOnce();
          expect(transaction.commit).not.toHaveBeenCalled();
        });
      });
    },
  );

  it.each([
    { dryRun: false, fallbackOk: true },
    { dryRun: true, fallbackOk: true },
    { dryRun: false, fallbackOk: false },
    { dryRun: true, fallbackOk: false },
  ])(
    "uses the default AuroHub release after an unavailable beta (dryRun=$dryRun, ok=$fallbackOk)",
    async ({ dryRun, fallbackOk }) => {
      await withPluginState("plugin-update-channel-retry", async (state) => {
        const installPath = state.statePath("extensions", "demo");
        const config = singleInstallConfig("demo", {
          source: "aurohub",
          spec: "aurohub:demo",
          aurohubPackage: "demo",
          installPath,
        });
        const install = vi
          .spyOn(aurohub, "installPluginFromAuroHub")
          .mockResolvedValueOnce({
            ok: false,
            code: "version_not_found",
            error: "version not found: beta",
          })
          .mockImplementationOnce(async (options) => {
            if (!fallbackOk) {
              return {
                ok: false,
                code: "artifact_unavailable",
                error: "default release unavailable",
              };
            }
            if (!dryRun) {
              const stagedArtifactDir = state.path("stage");
              writeArtifacts(stagedArtifactDir, {
                "package.json": {
                  name: "demo",
                  version: "1.2.4",
                  aurotrone: { extensions: ["./index.js"] },
                },
                "index.js": "export default function register() {}\n",
                "aurotrone.plugin.json": { id: "demo", configSchema: { type: "object" } },
              });
              await options.onBeforePluginArtifactCommit?.({
                pluginId: "demo",
                stagedArtifactDir,
                currentArtifactDir: installPath,
                mode: "update",
              });
            }
            return {
              ok: true,
              pluginId: "demo",
              targetDir: installPath,
              version: "1.2.4",
              extensions: ["index.js"],
              packageName: "demo",
              aurohub: {
                source: "aurohub",
                aurohubUrl: "https://aurohub.ai",
                aurohubPackage: "demo",
                aurohubFamily: "code-plugin",
              },
            };
          });
        const npm = vi.spyOn(installer, "installPluginFromNpmSpec");
        const info = vi.fn();
        const warn = vi.fn();

        const result = await updateNpmInstalledPlugins({
          config,
          dryRun,
          updateChannel: "beta",
          onCapabilityConsent: acceptCapabilities,
          logger: { info, warn },
        });

        expect(install.mock.calls.map(([options]) => options.spec)).toEqual([
          "aurohub:demo@beta",
          "aurohub:demo",
        ]);
        expect(npm).not.toHaveBeenCalled();
        expect(warn).not.toHaveBeenCalled();
        expect(info).not.toHaveBeenCalled();
        if (!fallbackOk) {
          expect(result.config).toBe(config);
          expect(result.changed).toBe(false);
          expect(result.outcomes).toEqual([
            expect.objectContaining({
              status: "error",
              code: "artifact_unavailable",
              message: `Failed to ${dryRun ? "check" : "update"} demo: default release unavailable (AuroHub aurohub:demo).`,
            }),
          ]);
          return;
        }
        if (dryRun) {
          expect(result.config).toBe(config);
          expect(result.changed).toBe(false);
        } else {
          expect(result.config.plugins?.installs?.demo).toMatchObject({
            source: "aurohub",
            spec: "aurohub:demo",
            installPath,
            version: "1.2.4",
            aurohubPackage: "demo",
          });
        }
        expect(result.outcomes[0]?.message).toBe(
          `${dryRun ? "Would update" : "Updated"} demo: unknown -> 1.2.4.`,
        );
      });
    },
  );

  it.each(["initial", "beta-fallback"] as const)(
    "preserves installer and lease cleanup failures during the %s AuroHub attempt",
    async (stage) => {
      await withPluginState("plugin-update-errors", async (state) => {
        const installerError = new Error("plugin installer failed");
        const cleanupError = new Error("lease cleanup failed");
        const install = vi.spyOn(aurohub, "installPluginFromAuroHub");
        if (stage === "beta-fallback") {
          install.mockResolvedValueOnce({
            ok: false,
            code: "version_not_found",
            error: "beta release unavailable",
          });
        }
        install.mockRejectedValueOnce(installerError);
        const cleanup = createAurotroneStateLeaseCleanup({
          revoke() {},
          finish: async () => {
            throw cleanupError;
          },
          workerOwner: () => undefined,
        });
        const withLease = auroPackageLease.withAuroPackageLifecycleLease;
        vi.spyOn(auroPackageLease, "withAuroPackageLifecycleLease").mockImplementationOnce(
          (artifact, operation, options) =>
            withLease(
              artifact,
              (lease, identity) =>
                cleanup.run(
                  () => operation(lease, identity),
                  () => {},
                ),
              options,
            ),
        );
        const pluginId = "update-error-fixture";
        const config = singleInstallConfig(pluginId, {
          source: "aurohub",
          spec: `aurohub:${pluginId}`,
          aurohubPackage: pluginId,
          installPath: state.statePath("extensions", pluginId),
          version: "1.2.3",
        });

        const result = await updateNpmInstalledPlugins({
          config,
          ...(stage === "beta-fallback" ? { updateChannel: "beta" } : {}),
        });

        expect(result.changed).toBe(false);
        expect(result.config).toBe(config);
        expect(result.outcomes).toEqual([
          expect.objectContaining({
            pluginId,
            status: "error",
            message: expect.stringContaining(installerError.message),
          }),
        ]);
        expect(result.outcomes[0]?.message).toContain(cleanupError.message);
      });
    },
  );

  it.each([
    ["untrusted", "version_not_found"],
    ["blocked", "aurohub_download_blocked"],
    ["integrity", "archive_integrity_mismatch"],
    ["catalog-behind", "version_not_found"],
    ["newer-pin", "version_not_found"],
  ] as const)("does not use npm to bypass a AuroHub %s refusal", async (reason, code) => {
    await withPluginState("update-source-authority", async (state) => {
      const installPath = state.statePath("extensions", "codex");
      const installedVersion = reason === "newer-pin" ? "2026.9.9" : "2026.9.7";
      await state.writeJson("extensions/codex/package.json", {
        name: "@aurotrone/codex",
        version: installedVersion,
        aurotrone: { extensions: ["./index.js"] },
      });
      const payload = "export default function register() {}\n";
      await state.writeText("extensions/codex/index.js", payload);
      const config = singleInstallConfig(
        "codex",
        {
          source: "aurohub" as const,
          spec:
            reason === "newer-pin" ? "aurohub:@aurotrone/codex@2026.9.9" : "aurohub:@aurotrone/codex",
          aurohubPackage: "@aurotrone/codex",
          aurohubChannel: "official" as const,
          aurohubUrl: reason === "untrusted" ? "https://registry.example" : "https://aurohub.ai",
          installPath,
          version: installedVersion,
        },
        { entries: { codex: { enabled: true } } },
      );
      if (reason === "catalog-behind") {
        const entry = installableEntry("@aurotrone/codex", {
          sourceRef: "public-npm",
          package: "@aurotrone/codex",
          version: "2026.9.7",
        });
        entry.aurotrone = { plugin: { id: "codex" } };
        const getEntry = catalog.getOfficialExternalPluginCatalogEntry;
        vi.spyOn(catalog, "getOfficialExternalPluginCatalogEntry").mockImplementation((id) =>
          id === "codex" ? entry : getEntry(id),
        );
      }
      vi.spyOn(aurohub, "installPluginFromAuroHub").mockResolvedValue({
        ok: false,
        code,
        version: reason === "newer-pin" ? "2026.9.9" : "2026.9.8",
        error: reason,
      });
      const npm = vi
        .spyOn(installer, "installPluginFromNpmSpec")
        .mockRejectedValue(new Error("unexpected source switch"));
      const result = await updateNpmInstalledPlugins({
        config,
        coreVersion: "2026.9.8",
        updateChannel: "stable",
        versionBoundPluginIds: new Set(["codex"]),
        retainOnUnavailable: true,
      });
      expect(npm).not.toHaveBeenCalled();
      if (reason === "newer-pin" || reason === "catalog-behind") {
        expect(aurohub.installPluginFromAuroHub).toHaveBeenCalledWith(
          expect.objectContaining({
            spec: `aurohub:@aurotrone/codex@${reason === "newer-pin" ? "2026.9.9" : "2026.9.8"}`,
          }),
        );
      }
      if (reason === "catalog-behind") {
        expect(result.outcomes[0]).toMatchObject({
          status: "unchanged",
          code: "plugin-target-unavailable",
        });
      }
      expect(result.config).toBe(config);
      expect(await fs.readFile(path.join(installPath, "index.js"), "utf8")).toBe(payload);
    });
  });

  it("keeps dry-run checks free of lifecycle lease writes", async () => {
    await withPluginState("plugin-update-dry-run", async (state) => {
      const before = await fs.readdir(state.stateDir);
      expect(await updateNpmInstalledPlugins({ config: {}, dryRun: true })).toMatchObject({
        changed: false,
        outcomes: [],
      });
      expect(await fs.readdir(state.stateDir)).toEqual(before);
    });
  });

  it.each(["native", "worker"] as const)(
    "stops unchanged-package host repair after revocation under a %s owner and lets a fresh updater finish",
    async (owner) => {
      await withPluginState("plugin-update-host-owner", async (state) => {
        const pluginId = "registered-peer";
        const packageDir = state.statePath("extensions", pluginId);
        const peerLink = path.join(packageDir, "node_modules", "aurotrone");
        const oldHost = state.path("old-host");
        await fs.mkdir(oldHost);
        await fs.writeFile(
          path.join(oldHost, "package.json"),
          '{"name":"aurotrone","version":"0.0.0"}',
        );
        await fs.mkdir(path.dirname(peerLink), { recursive: true });
        await state.writeJson(`extensions/${pluginId}/package.json`, {
          name: pluginId,
          version: "1.0.0",
          peerDependencies: { aurotrone: "*" },
        });
        await fs.symlink(oldHost, peerLink, "junction");
        const config = singleInstallConfig(pluginId, {
          source: "npm" as const,
          spec: `${pluginId}@1.0.0`,
          installPath: packageDir,
          resolvedName: pluginId,
          resolvedSpec: `${pluginId}@1.0.0`,
          resolvedVersion: "1.0.0",
        });
        await useUpdateControl(state);
        vi.spyOn(installMetadata, "resolveNpmSpecMetadata").mockResolvedValue({
          ok: true,
          metadata: { name: pluginId, version: "1.0.0", resolvedSpec: `${pluginId}@1.0.0` },
        });
        const npmInstall = vi.spyOn(installer, "installPluginFromNpmSpec");
        for (const revoke of [true, false]) {
          await withUpdater(state, async (fence) => {
            const unlink = fs.unlink.bind(fs);
            const removal = vi.spyOn(fs, "unlink").mockImplementation(async (file) => {
              await unlink(file);
              if (String(file) === peerLink && revoke) {
                releaseUpdateCommandPreflightForHandoff(fence);
              }
            });
            syncBuiltinESMExports();
            try {
              const withLease =
                owner === "native" ? withPluginLifecycleLease : withPluginLifecycleLeaseAsync;
              const operation = withLease(
                { env: state.env, assertCurrent: fence.assertCurrent },
                () => updateNpmInstalledPlugins({ config }),
              );
              if (revoke) {
                await expect(operation).rejects.toThrow("ownership is no longer current");
                await expect(fs.lstat(peerLink)).rejects.toHaveProperty("code", "ENOENT");
              } else {
                expect(await operation).toMatchObject({
                  changed: true,
                  outcomes: [{ status: "unchanged" }],
                });
                expect(
                  await auditDeclaredAurotroneHostDependency({ packageDir, packageName: pluginId }),
                ).toBeNull();
                expect(await fs.realpath(peerLink)).not.toBe(oldHost);
              }
            } finally {
              removal.mockRestore();
              syncBuiltinESMExports();
            }
          });
        }
        expect(npmInstall).not.toHaveBeenCalled();
      });
    },
  );
});
