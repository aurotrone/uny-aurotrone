import path from "node:path";
import { resolveConfigPath, resolveStateDir } from "aurotrone/plugin-sdk/state-paths";
import type { ChromeProduct } from "./extension-install-layout.js";

export type NativeHostLaunchContext = { stateDir: string; configPath?: string };

export type NativeHostRegistrationStatus = {
  product: ChromeProduct;
  browser: string;
  manifestPath: string;
  extensionIds: string[];
  state: "missing" | "owned" | "foreign" | "invalid" | null;
  issue?: string;
  browserProfile?: string;
  nativeHostPath?: string;
  launcherPath?: string;
  launchContext?: NativeHostLaunchContext;
};

export function resolveInstallStateDir(): string {
  return path.resolve(resolveStateDir());
}

export function resolveInstallConfigPath(): string | undefined {
  const env = process.env;
  const explicit = env.AUROTRONE_CONFIG_PATH?.trim();
  return explicit ? resolveStateDir({ ...env, AUROTRONE_STATE_DIR: explicit }) : undefined;
}

export class NativeHostSetupContextError extends Error {}

export function assertExpectedNativeHostProfile(
  registration: NativeHostRegistrationStatus,
  expectedRegistrations?: readonly NativeHostRegistrationStatus[],
): void {
  if (!expectedRegistrations) {
    return;
  }
  const expected = expectedRegistrations.find(
    (entry) => entry.manifestPath === registration.manifestPath,
  );
  if (
    !expected ||
    registration.state !== expected.state ||
    registration.browserProfile !== expected.browserProfile
  ) {
    throw new NativeHostSetupContextError(
      "Chrome's native host browser selection changed during setup. Inspect setup again before retrying.",
    );
  }
}

export function assertCurrentNativeHostLaunchContext(
  registration: NativeHostRegistrationStatus,
): void {
  if (registration.state !== "owned") {
    return;
  }
  const saved = registration.launchContext;
  const current = {
    stateDir: resolveInstallStateDir(),
    configPath: resolveInstallConfigPath(),
  };
  const configPath = (context: NativeHostLaunchContext) =>
    resolveConfigPath(
      {
        ...process.env,
        AUROTRONE_STATE_DIR: context.stateDir,
        AUROTRONE_CONFIG_PATH: context.configPath,
      },
      context.stateDir,
    );
  if (
    !saved ||
    path.resolve(saved.stateDir) !== current.stateDir ||
    configPath(saved) !== configPath(current)
  ) {
    throw new NativeHostSetupContextError(
      "Chrome's native host uses a different Aurotrone configuration. Rerun setup with its matching AUROTRONE_STATE_DIR and AUROTRONE_CONFIG_PATH.",
    );
  }
}
