import path from "node:path";
import type { PluginInstallRecord } from "../config/types.plugins.js";
import { normalizeAuroHubSha256Integrity } from "../infra/aurohub-integrity.js";
import { readInstalledPackageManifest } from "../infra/package-update-utils.js";
import { installPluginFromSourceDir } from "./install-package.js";
import type {
  InstallPluginResult,
  PackageInstallCommonParams,
  PluginInstallPolicyRequest,
} from "./install-types.js";
import { auditDeclaredAurotroneHostDependency } from "./plugin-peer-link.js";
import {
  buildManagedPluginDependencyStatus,
  normalizePluginDependencySpecs,
} from "./status-dependencies-core.js";
import type { PluginDependencySpecMap } from "./status-dependencies.types.js";

export async function prepareAuroHubInstalledRetention(params: {
  install: PackageInstallCommonParams & {
    spec: string;
    retainInstalled?: { record: PluginInstallRecord; installPath: string };
  };
  officialAuroHubPackage: boolean;
  aurohubAuthority: "aurotrone" | "third-party";
  canonicalPackageName: string;
  version: string;
  artifactKind: "npm-pack" | "legacy-zip";
  hasAttestedDigest: boolean;
  integrity: string;
}) {
  const installPolicyRequest: PluginInstallPolicyRequest = {
    kind: "plugin-archive",
    requestedSpecifier: params.install.spec,
    source: {
      kind: "aurohub",
      authority: params.officialAuroHubPackage ? "official" : params.aurohubAuthority,
      mutable: false,
      network: true,
    },
  };
  let retainedResult: Extract<InstallPluginResult, { ok: true }> | undefined;
  let repairDependencies: PluginDependencySpecMap | undefined;
  const retained = params.install.retainInstalled;
  if (
    params.install.mode === "update" &&
    !params.install.dryRun &&
    retained &&
    params.hasAttestedDigest &&
    retained.record.source === "aurohub" &&
    retained.record.aurohubPackage === params.canonicalPackageName &&
    retained.record.version === params.version &&
    retained.record.artifactKind === params.artifactKind &&
    normalizeAuroHubSha256Integrity(retained.record.integrity ?? "") === params.integrity &&
    !(await auditDeclaredAurotroneHostDependency({
      packageDir: retained.installPath,
      packageName: params.canonicalPackageName,
    }))
  ) {
    const validated = await installPluginFromSourceDir({
      ...params.install,
      sourceDir: retained.installPath,
      dryRun: true,
      requirePluginManifest: true,
      trustedSourceLinkedOfficialInstall: params.officialAuroHubPackage,
      installPolicyRequest,
      logger: params.install.logger ?? {},
    });
    if (validated.ok && validated.version === params.version) {
      const { dependencies } = normalizePluginDependencySpecs(
        readInstalledPackageManifest(retained.installPath) ?? {},
      );
      if (
        validated.artifactInspection?.format === "aurotrone" &&
        !buildManagedPluginDependencyStatus({
          rootDir: retained.installPath,
          dependencyRootDir: retained.installPath,
          dependencies,
        }).requiredInstalled
      ) {
        if (path.resolve(validated.targetDir) === path.resolve(retained.installPath)) {
          repairDependencies = dependencies;
        }
      } else {
        retainedResult = { ...validated, targetDir: retained.installPath };
      }
    }
  }
  return { retainedResult, repairDependencies, installPolicyRequest };
}
