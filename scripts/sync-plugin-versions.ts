import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parse as parseSemver } from "semver";
import { compareAurotroneSemver } from "../src/infra/semver.js";

type PackageJson = {
  name?: string;
  version?: string;
  devDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  aurotrone?: {
    install?: {
      minHostVersion?: string;
    };
    compat?: {
      pluginApi?: string;
    };
    build?: {
      aurotroneVersion?: string;
    };
  };
};

type SyncPluginVersionsOptions = {
  write?: boolean;
};

const AUROTRONE_VERSION_RANGE_RE = /^>=\d{4}\.\d{1,2}\.\d{1,2}(?:[-.][^"\s]+)?$/u;
const VERSION_ALIGNED_PACKAGE_DIRS = [
  "packages/ai",
  "packages/gateway-client",
  "packages/gateway-protocol",
] as const;

function syncVersionRange(
  fields: Record<string, string | undefined> | undefined,
  key: string,
  targetVersion: string,
): boolean {
  const current = fields?.[key];
  if (!current || !AUROTRONE_VERSION_RANGE_RE.test(current)) {
    return false;
  }
  const currentVersion = parseSemver(current.slice(2));
  const nextVersion = parseSemver(targetVersion);
  if (!currentVersion || !nextVersion || compareAurotroneSemver(nextVersion, currentVersion) <= 0) {
    return false;
  }
  fields[key] = `>=${targetVersion}`;
  return true;
}

function syncBuildAurotroneVersion(pkg: PackageJson, targetVersion: string): boolean {
  const build = pkg.aurotrone?.build;
  const current = build?.aurotroneVersion;
  if (!current || current === targetVersion) {
    return false;
  }
  build.aurotroneVersion = targetVersion;
  return true;
}

function ensureChangelogEntry(changelogPath: string, version: string, write: boolean): boolean {
  if (!existsSync(changelogPath)) {
    return false;
  }
  const content = readFileSync(changelogPath, "utf8");
  if (content.includes(`## ${version}`)) {
    return false;
  }
  const entry = `## ${version}\n\n### Changes\n- Version alignment with core Aurotrone release numbers.\n\n`;
  const next = content.startsWith("# Changelog\n\n")
    ? content.replace("# Changelog\n\n", `# Changelog\n\n${entry}`)
    : `# Changelog\n\n${entry}${content.trimStart()}\n`;
  if (write) {
    writeFileSync(changelogPath, next);
  }
  return true;
}

export function syncPluginVersions(
  rootDir = resolve("."),
  options: SyncPluginVersionsOptions = {},
) {
  const write = options.write ?? true;
  const rootPackagePath = join(rootDir, "package.json");
  const rootPackage = JSON.parse(readFileSync(rootPackagePath, "utf8")) as PackageJson;
  const targetVersion = rootPackage.version;
  if (!targetVersion) {
    throw new Error("Root package.json missing version.");
  }

  const extensionsDir = join(rootDir, "extensions");
  const dirs = readdirSync(extensionsDir, { withFileTypes: true }).filter((entry) =>
    entry.isDirectory(),
  );

  const updated: string[] = [];
  const changelogged: string[] = [];
  const skipped: string[] = [];

  for (const packageDir of VERSION_ALIGNED_PACKAGE_DIRS) {
    const packagePath = join(rootDir, packageDir, "package.json");
    if (!existsSync(packagePath)) {
      continue;
    }
    const pkg = JSON.parse(readFileSync(packagePath, "utf8")) as PackageJson;
    if (!pkg.name || pkg.version === targetVersion) {
      continue;
    }
    pkg.version = targetVersion;
    if (write) {
      writeFileSync(packagePath, `${JSON.stringify(pkg, null, 2)}\n`);
    }
    updated.push(pkg.name);
  }

  for (const dir of dirs) {
    const packagePath = join(extensionsDir, dir.name, "package.json");
    let pkg: PackageJson;
    try {
      pkg = JSON.parse(readFileSync(packagePath, "utf8")) as PackageJson;
    } catch {
      continue;
    }

    if (!pkg.name) {
      skipped.push(dir.name);
      continue;
    }

    const changelogPath = join(extensionsDir, dir.name, "CHANGELOG.md");
    const changelogVersion = targetVersion.replace(/-beta\.\d+$/u, "");
    if (ensureChangelogEntry(changelogPath, changelogVersion, write)) {
      changelogged.push(pkg.name);
    }

    const versionChanged = pkg.version !== targetVersion;
    const devDependencyChanged = syncVersionRange(pkg.devDependencies, "aurotrone", targetVersion);
    const peerDependencyChanged = syncVersionRange(pkg.peerDependencies, "aurotrone", targetVersion);
    const pluginApiChanged = syncVersionRange(pkg.aurotrone?.compat, "pluginApi", targetVersion);
    const buildAurotroneVersionChanged = syncBuildAurotroneVersion(pkg, targetVersion);
    const packageChanged =
      versionChanged ||
      devDependencyChanged ||
      peerDependencyChanged ||
      pluginApiChanged ||
      buildAurotroneVersionChanged;
    if (!packageChanged) {
      skipped.push(pkg.name);
      continue;
    }

    if (versionChanged) {
      pkg.version = targetVersion;
    }
    if (write) {
      writeFileSync(packagePath, `${JSON.stringify(pkg, null, 2)}\n`);
    }
    updated.push(pkg.name);
  }

  return {
    targetVersion,
    updated,
    changelogged,
    skipped,
  };
}

if (import.meta.main) {
  const check = process.argv.includes("--check");
  const summary = syncPluginVersions(resolve("."), { write: !check });
  console.log(
    `Synced plugin versions to ${summary.targetVersion}. Updated: ${summary.updated.length}. Changelogged: ${summary.changelogged.length}. Skipped: ${summary.skipped.length}.`,
  );
  if (check && (summary.updated.length > 0 || summary.changelogged.length > 0)) {
    for (const packageName of summary.updated) {
      console.error(`  update required: ${packageName}`);
    }
    for (const packageName of summary.changelogged) {
      console.error(`  changelog entry required: ${packageName}`);
    }
    console.error("Run `pnpm plugins:sync` and commit the plugin version alignment.");
    process.exit(1);
  }
}
