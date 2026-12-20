import path from "node:path";
import type { AurotroneStateDatabaseOptions } from "../state/aurotrone-state-db.js";
import { resolveAurotroneStateSqlitePath } from "../state/aurotrone-state-db.paths.js";
import {
  hasActivePluginInstallRoots,
  resolveActivePluginInstallRoots,
} from "./install-root-context.js";

const LEGACY_INSTALLED_PLUGIN_INDEX_STORE_PATH = path.join("plugins", "installs.json");

export type InstalledPluginIndexStoreOptions = {
  env?: NodeJS.ProcessEnv;
  stateDir?: string;
  filePath?: string;
  artifactPreservingReadOnly?: boolean;
};

function resolveStoreEnv(options: InstalledPluginIndexStoreOptions): NodeJS.ProcessEnv {
  const env = options.env ?? process.env;
  if (options.stateDir) {
    return { ...env, AUROTRONE_STATE_DIR: options.stateDir };
  }
  if (hasActivePluginInstallRoots()) {
    return { ...env, AUROTRONE_STATE_DIR: resolveActivePluginInstallRoots(env).stateDir };
  }
  return env;
}

export function resolveInstalledPluginIndexStorePath(
  options: InstalledPluginIndexStoreOptions = {},
): string {
  if (options.filePath) {
    return options.filePath;
  }
  return resolveAurotroneStateSqlitePath(resolveStoreEnv(options));
}

export function resolveInstalledPluginIndexStateDatabaseOptions(
  options: InstalledPluginIndexStoreOptions = {},
): AurotroneStateDatabaseOptions {
  if (options.filePath) {
    return {
      ...(options.env ? { env: options.env } : {}),
      path: options.filePath,
    };
  }
  return { env: resolveStoreEnv(options) };
}

export function resolveLegacyInstalledPluginIndexStorePath(
  options: InstalledPluginIndexStoreOptions = {},
): string {
  if (options.filePath) {
    return options.filePath;
  }
  const env = options.env ?? process.env;
  const stateDir = options.stateDir ?? resolveActivePluginInstallRoots(env).stateDir;
  return path.join(stateDir, LEGACY_INSTALLED_PLUGIN_INDEX_STORE_PATH);
}

export function legacyInstalledPluginIndexUnsupportedMessage(sourcePath: string): string {
  return `Plugin install index ${sourcePath} uses a retired JSON format and was left unchanged. Run aurotrone doctor --fix to archive the original bytes in the retired-state recovery archive and continue.`;
}
