import type { BrowserConfig } from "../config/types.browser.js";
import type { AurotroneConfig } from "../config/types.aurotrone.js";
import type { ResolvedBrowserConfig, ResolvedBrowserProfile } from "./browser-types.js";
import { loadBundledPluginPublicSurfaceModuleSyncCore } from "./facade-loader.js";
export type {
  ResolvedBrowserConfig,
  ResolvedBrowserProfile,
  ResolvedBrowserTabCleanupConfig,
} from "./browser-types.js";

export const DEFAULT_AUROTRONE_BROWSER_ENABLED = true;
export const DEFAULT_BROWSER_EVALUATE_ENABLED = true;
export const DEFAULT_AUROTRONE_BROWSER_COLOR = "#FF4500";
export const DEFAULT_AUROTRONE_BROWSER_PROFILE_NAME = "aurotrone";
export const DEFAULT_BROWSER_DEFAULT_PROFILE_NAME = "aurotrone";
export const DEFAULT_BROWSER_ACTION_TIMEOUT_MS = 60_000;
export const DEFAULT_AI_SNAPSHOT_MAX_CHARS = 80_000;
export const DEFAULT_UPLOAD_DIR = "/tmp/aurotrone/uploads";

type BrowserProfilesSurface = {
  resolveBrowserConfig: (
    cfg: BrowserConfig | undefined,
    rootConfig?: AurotroneConfig,
  ) => ResolvedBrowserConfig;
  resolveProfile: (
    resolved: ResolvedBrowserConfig,
    profileName: string,
  ) => ResolvedBrowserProfile | null;
};

function loadBrowserProfilesSurface(): BrowserProfilesSurface {
  return loadBundledPluginPublicSurfaceModuleSyncCore<BrowserProfilesSurface>({
    dirName: "browser",
    artifactBasename: "browser-profiles.js",
  });
}

export function resolveBrowserConfig(
  cfg: BrowserConfig | undefined,
  rootConfig?: AurotroneConfig,
): ResolvedBrowserConfig {
  return loadBrowserProfilesSurface().resolveBrowserConfig(cfg, rootConfig);
}

export function resolveProfile(
  resolved: ResolvedBrowserConfig,
  profileName: string,
): ResolvedBrowserProfile | null {
  return loadBrowserProfilesSurface().resolveProfile(resolved, profileName);
}
