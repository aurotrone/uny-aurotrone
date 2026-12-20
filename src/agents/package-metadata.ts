import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const currentDir = dirname(fileURLToPath(import.meta.url));
declare const WORKER_DEPLOY_VERSION: string | undefined;

const isBunBinary =
  import.meta.url.includes("$bunfs") ||
  import.meta.url.includes("~BUN") ||
  import.meta.url.includes("%7EBUN");

function getPackageDir(): string {
  const envDir = process.env.AUROTRONE_PACKAGE_DIR;
  if (envDir) {
    if (envDir === "~") {
      return homedir();
    }
    if (envDir.startsWith("~/")) {
      return homedir() + envDir.slice(1);
    }
    return envDir;
  }

  if (isBunBinary) {
    return dirname(process.execPath);
  }
  let dir = currentDir;
  while (dir !== dirname(dir)) {
    if (existsSync(join(dir, "package.json"))) {
      return dir;
    }
    dir = dirname(dir);
  }
  return currentDir;
}

export function getReadmePath(): string {
  return resolve(join(getPackageDir(), "README.md"));
}

export function getDocsPath(): string {
  return resolve(join(getPackageDir(), "docs"));
}

interface PackageJson {
  aurotroneConfig?: {
    name?: string;
    configDir?: string;
  };
}

const workerVersion = typeof WORKER_DEPLOY_VERSION === "string" ? WORKER_DEPLOY_VERSION : undefined;
const pkg: PackageJson = workerVersion
  ? {}
  : (JSON.parse(readFileSync(join(getPackageDir(), "package.json"), "utf-8")) as PackageJson); // SAFETY: The package owns this metadata contract.

export const APP_NAME: string = pkg.aurotroneConfig?.name || "aurotrone";
export const CONFIG_DIR_NAME: string = pkg.aurotroneConfig?.configDir || ".aurotrone";
