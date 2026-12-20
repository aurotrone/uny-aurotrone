import { lstatSync, statSync } from "node:fs";
import path from "node:path";
import { asOptionalRecord } from "@aurotrone/normalization-core/record-coerce";
import {
  getEmbeddedStandaloneRuntimeRoot,
  isStandaloneRuntimeExecutable,
  readStandaloneRuntimeManifest,
  readStandaloneRuntimeManifestForRoot,
} from "../../cli-invocation.mjs";
import type { PluginInstallRecord } from "../config/types.plugins.js";
import {
  resolveAppRuntimeGitReleasePrefix,
  resolveServingGitReleasePrefix,
} from "../infra/git-release-paths.js";
import { resolveUserPath } from "../infra/home-dir.js";
import { resolveAurotronePackageRootSync } from "../infra/aurotrone-root.js";
import { sameFsObject } from "../infra/path-case.js";
import { isPathInside } from "../infra/path-guards.js";
import {
  resolveDefaultPluginNpmDir,
  resolvePluginInstallDir,
  resolveRegisteredGitCheckout,
} from "./install-paths.js";
import type { InstalledPluginIndexStoreOptions } from "./installed-plugin-index-store-path.js";
import { listManagedPluginNpmRootsForInstallRecords } from "./installed-plugin-npm-roots.js";
import { listNpmPackageDirs } from "./npm-package-dirs.js";
import { safeRealpathSync } from "./path-safety.js";
import {
  linkAurotronePeerDependency,
  readSafePackageManifest,
  safeRealpath,
  type PluginPeerLinkLogger,
} from "./plugin-peer-link-target.js";

type RelinkManagedNpmRootResult = {
  repaired: number;
};

export type AurotronePeerLinkAuditIssue = {
  packageName: string;
  packageDir: string;
  reason: string;
};

type AuditManagedNpmRootResult = {
  issues: AurotronePeerLinkAuditIssue[];
};

type AurotroneHostDependency = {
  declaration: "peerDependencies" | "dependencies" | "optionalDependencies";
  spec: string;
};

type RegisteredAurotroneHostLinkResult = {
  repaired: number;
  issues: AurotronePeerLinkAuditIssue[];
};

export function resolveAurotroneHostDependency(manifest: {
  dependencies?: unknown;
  optionalDependencies?: unknown;
  peerDependencies?: unknown;
}): AurotroneHostDependency | null {
  for (const declaration of ["peerDependencies", "optionalDependencies", "dependencies"] as const) {
    const spec = asOptionalRecord(manifest[declaration])?.aurotrone;
    if (typeof spec === "string" && spec) {
      return { declaration, spec };
    }
  }
  return null;
}

async function readPackageAurotroneLinkDependencies(
  packageDir: string,
  onPackageReadError?: (error: unknown, packageDir: string) => void,
): Promise<Record<string, string> | undefined> {
  try {
    const manifest = await readSafePackageManifest(packageDir);
    const dependency = manifest ? resolveAurotroneHostDependency(manifest) : null;
    return dependency ? { aurotrone: dependency.spec } : undefined;
  } catch (error) {
    if (!onPackageReadError) {
      throw error;
    }
    onPackageReadError(error, packageDir);
    return undefined;
  }
}

async function listManagedNpmRootPackageDirs(npmRoot: string): Promise<string[]> {
  const packageDirs = await listNpmPackageDirs(npmRoot, {
    includeEntry: (entry, scoped) => entry.isDirectory() && (scoped || !entry.name.startsWith(".")),
  });
  return packageDirs.toSorted((a, b) => a.localeCompare(b));
}

function managedPackageNameFromDir(params: { npmRoot: string; packageDir: string }): string {
  return path
    .relative(path.join(params.npmRoot, "node_modules"), params.packageDir)
    .split(path.sep)
    .join("/");
}

function resolveAurotroneHostRoot(): string | null {
  const embeddedRoot = getEmbeddedStandaloneRuntimeRoot();
  if (embeddedRoot) {
    return safeRealpathSync(embeddedRoot) ?? embeddedRoot;
  }
  const manifest = readStandaloneRuntimeManifest();
  return manifest
    ? path.resolve(path.dirname(process.execPath), manifest.runtime.path)
    : resolveAurotronePackageRootSync({
        argv1: process.argv[1],
        moduleUrl: import.meta.url,
        cwd: process.cwd(),
      });
}

export function openAuroHostRootsMatch(currentRoot: string, expectedRoot: string): boolean {
  const current = safeRealpathSync(currentRoot);
  const expected = safeRealpathSync(expectedRoot);
  if (!current || !expected) {
    return false;
  }
  if (current === expected) {
    return true;
  }
  try {
    const currentIdentity = statSync(current, { bigint: true });
    if (
      currentIdentity.ino !== 0n &&
      sameFsObject(currentIdentity, statSync(expected, { bigint: true }))
    ) {
      return true;
    }
    const left = readStandaloneRuntimeManifestForRoot(current);
    const right = readStandaloneRuntimeManifestForRoot(expected);
    return Boolean(
      left?.aurotrone.commit &&
      left.executable.sha256 &&
      left.runtime.sha256 &&
      right &&
      left.aurotrone.commit === right.aurotrone.commit &&
      left.aurotrone.version === right.aurotrone.version &&
      left.executable.sha256 === right.executable.sha256 &&
      left.runtime.sha256 === right.runtime.sha256,
    );
  } catch {
    return false;
  }
}

function auditAurotronePeerDependency(params: {
  hostRoot: string;
  packageDir: string;
  npmRoot?: string;
  packageName?: string;
}): AurotronePeerLinkAuditIssue | null {
  const packageName =
    params.packageName ??
    (params.npmRoot
      ? managedPackageNameFromDir({
          npmRoot: params.npmRoot,
          packageDir: params.packageDir,
        })
      : path.basename(params.packageDir));
  const issue = (reason: string): AurotronePeerLinkAuditIssue => ({
    packageName,
    packageDir: params.packageDir,
    reason: isStandaloneRuntimeExecutable()
      ? reason + ". Run `aurotrone doctor --fix` with the selected runtime, then restart the Gateway"
      : reason,
  });
  const nodeModulesDir = path.join(params.packageDir, "node_modules");
  try {
    const existing = lstatSync(nodeModulesDir);
    if (!existing.isDirectory() || existing.isSymbolicLink()) {
      return issue(`${nodeModulesDir} is not a real directory`);
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return issue(`missing ${path.join(nodeModulesDir, "aurotrone")}`);
    }
    throw error;
  }

  const linkPath = path.join(nodeModulesDir, "aurotrone");
  const currentTarget = safeRealpathSync(linkPath);
  if (!currentTarget) {
    return issue(`missing ${linkPath}`);
  }
  const expectedTarget = safeRealpathSync(params.hostRoot) ?? params.hostRoot;
  if (!openAuroHostRootsMatch(currentTarget, expectedTarget)) {
    return issue(`${linkPath} points to ${currentTarget} instead of ${expectedTarget}`);
  }
  return null;
}

export function auditAurotronePeerDependencyLinkSync(params: {
  packageDir: string;
  packageName?: string;
}): AurotronePeerLinkAuditIssue | null {
  const packageName = params.packageName ?? path.basename(params.packageDir);
  const hostRoot = resolveAurotroneHostRoot();
  if (!hostRoot) {
    return {
      packageName,
      packageDir: params.packageDir,
      reason: "could not locate aurotrone package root",
    };
  }
  return auditAurotronePeerDependency({
    hostRoot,
    packageDir: params.packageDir,
    packageName,
  });
}

export async function auditAurotronePeerDependencyLink(
  params: Parameters<typeof auditAurotronePeerDependencyLinkSync>[0],
): Promise<AurotronePeerLinkAuditIssue | null> {
  return auditAurotronePeerDependencyLinkSync(params);
}

export async function auditDeclaredAurotroneHostDependency(params: {
  packageDir: string;
  packageName?: string;
}): Promise<AurotronePeerLinkAuditIssue | null> {
  const dependencies = await readPackageAurotroneLinkDependencies(params.packageDir);
  if (!dependencies) {
    return null;
  }
  return await auditAurotronePeerDependencyLink(params);
}

export async function linkAurotronePeerDependencies(params: {
  installedDir: string;
  peerDependencies: Record<string, string>;
  logger: PluginPeerLinkLogger;
  hostRoot?: string;
  beforePersistentApply?: () => void;
  beforePersistentEffect?: () => void | Promise<void>;
}): Promise<{ repaired: number; skipped: number }> {
  if (!Object.keys(params.peerDependencies).includes("aurotrone")) {
    return { repaired: 0, skipped: 0 };
  }

  const hostRoot = params.hostRoot ?? resolveAurotroneHostRoot();
  if (!hostRoot) {
    params.logger.warn?.(
      "Could not locate aurotrone package root to symlink peerDependencies; plugin may fail to resolve aurotrone at runtime.",
    );
    return { repaired: 0, skipped: 1 };
  }

  const result = await linkAurotronePeerDependency({ ...params, hostRoot });
  return { repaired: result === "linked" ? 1 : 0, skipped: result === "skipped" ? 1 : 0 };
}

export async function reconcileRegisteredAurotroneHostLinks(
  params: InstalledPluginIndexStoreOptions & {
    installRecords: Record<string, PluginInstallRecord>;
    extensionsDir: string;
    mode: "audit" | "repair";
    /**
     * Set only by Gateway startup: an Aurotrone.app build is the host only when it serves.
     * The app's terminal command can run a newer build than an older pinned service.
     * Startup preflight has already refused a live Gateway owner (admission.live-owner).
     */
    gatewayStart?: boolean;
    logger?: PluginPeerLinkLogger;
    onPackageReadError?: (error: unknown, packageDir: string) => void;
    beforePersistentApply?: () => void;
    beforePersistentEffect?: () => void | Promise<void>;
  },
): Promise<RegisteredAurotroneHostLinkResult> {
  const extensionsRoot = path.resolve(params.extensionsDir);
  const extensionsRootRealPath = await safeRealpath(extensionsRoot);
  const gitEnv = params.stateDir
    ? { ...(params.env ?? process.env), AUROTRONE_STATE_DIR: params.stateDir }
    : params.env;

  let repaired = 0;
  const issues: AurotronePeerLinkAuditIssue[] = [];
  for (const [pluginId, record] of Object.entries(params.installRecords).toSorted(
    ([left], [right]) => left.localeCompare(right),
  )) {
    if (record.source === "git") {
      const checkout = await resolveRegisteredGitCheckout(record, gitEnv);
      if (
        !checkout ||
        !(await readPackageAurotroneLinkDependencies(checkout, params.onPackageReadError))
      ) {
        continue;
      }
      const issue = await auditAurotronePeerDependencyLink({
        packageDir: checkout,
        packageName: pluginId,
      });
      if (issue) {
        issues.push(issue);
      }
      if (params.mode !== "repair") {
        continue;
      }
      const host = resolveAurotroneHostRoot();
      const hostRoot = host ? await safeRealpath(host) : null;
      const gitReleasePrefix = hostRoot
        ? (resolveServingGitReleasePrefix(hostRoot) ??
          (params.gatewayStart ? resolveAppRuntimeGitReleasePrefix(hostRoot) : null))
        : null;
      if (!hostRoot || !gitReleasePrefix) {
        continue;
      }
      const result = await linkAurotronePeerDependency({
        installedDir: checkout,
        hostRoot,
        gitReleasePrefix,
        logger: params.logger ?? {},
        beforePersistentApply: params.beforePersistentApply,
        beforePersistentEffect: params.beforePersistentEffect,
      });
      repaired += Number(result === "linked");
      continue;
    }
    if (
      !extensionsRootRealPath ||
      (record.source !== "npm" && record.source !== "aurohub" && record.source !== "archive") ||
      !record.installPath?.trim()
    ) {
      continue;
    }

    let packageDir: string;
    let expectedPackageDir: string;
    try {
      packageDir = path.resolve(resolveUserPath(record.installPath, params.env));
      expectedPackageDir = path.resolve(resolvePluginInstallDir(pluginId, extensionsRoot));
    } catch {
      params.logger?.warn?.(
        `Skipped registered plugin ${pluginId}: invalid install path or plugin ID.`,
      );
      continue;
    }

    const packageRealPath = await safeRealpath(packageDir);
    const expectedPackageRealPath = path.join(
      extensionsRootRealPath,
      path.relative(extensionsRoot, expectedPackageDir),
    );
    if (!packageRealPath) {
      continue;
    }
    if (!isPathInside(extensionsRootRealPath, packageRealPath)) {
      if (
        params.logger?.warn &&
        listManagedPluginNpmRootsForInstallRecords({
          npmRoot: params.stateDir
            ? path.join(params.stateDir, "npm")
            : resolveDefaultPluginNpmDir(params.env),
          installRecords: { [pluginId]: record },
          env: params.env,
        }).length === 0
      ) {
        params.logger.warn(`Skipped registered plugin ${pluginId}: outside the extensions root.`);
      }
      continue;
    }
    if (packageRealPath !== expectedPackageRealPath) {
      params.logger?.warn?.(`Skipped registered plugin ${pluginId}: resolves to another plugin.`);
      continue;
    }

    const dependencies = await readPackageAurotroneLinkDependencies(
      packageDir,
      params.onPackageReadError,
    );
    if (!dependencies) {
      continue;
    }
    const issue = await auditAurotronePeerDependencyLink({
      packageDir,
      packageName: pluginId,
    });
    if (issue) {
      issues.push(issue);
    }
    if (params.mode !== "repair") {
      continue;
    }

    const result = await linkAurotronePeerDependencies({
      installedDir: packageDir,
      peerDependencies: dependencies,
      logger: params.logger ?? {},
      beforePersistentApply: params.beforePersistentApply,
      beforePersistentEffect: params.beforePersistentEffect,
    });
    repaired += result.repaired;
  }
  return { repaired, issues };
}

export async function repairInstalledAurotroneHostLinks(
  params: InstalledPluginIndexStoreOptions & {
    managedNpmRoots: string[];
    installRecords: Record<string, PluginInstallRecord>;
    extensionsDir: string;
    gatewayStart?: boolean;
    logger: PluginPeerLinkLogger;
    onPackageReadError?: (
      error: unknown,
      packageDir: string,
      kind: "managed npm" | "registered",
    ) => void;
    beforePersistentApply?: () => void;
    beforePersistentEffect?: () => void | Promise<void>;
  },
): Promise<{ managedRepaired: number; registeredRepaired: number }> {
  const onPackageReadError = params.onPackageReadError;
  const results = await Promise.allSettled(
    params.managedNpmRoots.map((npmRoot) =>
      relinkManagedNpmRoot({
        ...params,
        npmRoot,
        onPackageReadError: onPackageReadError
          ? (error, packageDir) => onPackageReadError(error, packageDir, "managed npm")
          : undefined,
      }),
    ),
  );
  let managedRepaired = 0;
  for (const result of results) {
    if (result.status === "rejected") {
      throw result.reason;
    }
    managedRepaired += result.value.repaired;
  }
  const registered = await reconcileRegisteredAurotroneHostLinks({
    ...params,
    mode: "repair",
    onPackageReadError: onPackageReadError
      ? (error, packageDir) => onPackageReadError(error, packageDir, "registered")
      : undefined,
  });
  return { managedRepaired, registeredRepaired: registered.repaired };
}

export async function relinkAurotronePeerDependenciesInManagedNpmRoot(
  params: InstalledPluginIndexStoreOptions & {
    npmRoot: string;
    beforePersistentApply?: () => void;
    logger: PluginPeerLinkLogger;
    onPackageReadError?: (error: unknown, packageDir: string) => void;
    beforePersistentEffect?: () => void | Promise<void>;
  },
): Promise<RelinkManagedNpmRootResult> {
  return await relinkManagedNpmRoot(params);
}

async function relinkManagedNpmRoot(
  params: Parameters<typeof relinkAurotronePeerDependenciesInManagedNpmRoot>[0],
): Promise<RelinkManagedNpmRootResult> {
  let repaired = 0;
  for (const packageDir of await listManagedNpmRootPackageDirs(params.npmRoot)) {
    const openAuroLinkDependencies = await readPackageAurotroneLinkDependencies(
      packageDir,
      params.onPackageReadError,
    );
    if (!openAuroLinkDependencies) {
      continue;
    }
    const result = await linkAurotronePeerDependencies({
      installedDir: packageDir,
      peerDependencies: openAuroLinkDependencies,
      logger: params.logger,
      beforePersistentApply: params.beforePersistentApply,
      beforePersistentEffect: params.beforePersistentEffect,
    });
    repaired += result.repaired;
  }
  return { repaired };
}

export async function auditAurotronePeerDependenciesInManagedNpmRoot(params: {
  npmRoot: string;
  onPackageReadError?: (error: unknown, packageDir: string) => void;
}): Promise<AuditManagedNpmRootResult> {
  const hostRoot = resolveAurotroneHostRoot();
  if (!hostRoot) {
    return { issues: [] };
  }

  const issues: AurotronePeerLinkAuditIssue[] = [];
  for (const packageDir of await listManagedNpmRootPackageDirs(params.npmRoot)) {
    const openAuroLinkDependencies = await readPackageAurotroneLinkDependencies(
      packageDir,
      params.onPackageReadError,
    );
    if (!openAuroLinkDependencies) {
      continue;
    }
    const issue = auditAurotronePeerDependency({
      hostRoot,
      npmRoot: params.npmRoot,
      packageDir,
    });
    if (issue) {
      issues.push(issue);
    }
  }
  return { issues };
}
