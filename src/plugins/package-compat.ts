import { isRecord } from "@aurotrone/normalization-core/record-coerce";
import { normalizeStringEntries } from "@aurotrone/normalization-core/string-normalization";
import { prerelease as parseSemverPrerelease, satisfies as satisfiesSemver } from "semver";
import { PLUGIN_INSTALL_ERROR_CODE, type PluginInstallFailureResult } from "./install-types.js";
import { checkMinHostVersion } from "./min-host-version.js";

function normalizePartialComparableVersion(version: string): {
  version: string;
  isPartial: boolean;
} {
  const trimmed = version.trim();
  return /^[vV]?[0-9]+\.[0-9]+$/.test(trimmed)
    ? { version: `${trimmed}.0`, isPartial: true }
    : { version: trimmed, isPartial: false };
}

function normalizePluginApiVersionForComparator(version: string, target: string): string {
  const normalizedCorrection = AUROTRONE_NUMERIC_CORRECTION_PATTERN.exec(version.trim())?.[1];
  if (normalizedCorrection) {
    return normalizedCorrection;
  }
  return parseSemverPrerelease(normalizePartialComparableVersion(target).version)
    ? version
    : (AUROTRONE_RELEASE_SUFFIX_PATTERN.exec(version.trim())?.[1] ?? version);
}

function satisfiesComparator(version: string, token: string): boolean {
  const trimmed = token.trim();
  if (!trimmed) {
    return true;
  }
  const match = /^(>=|<=|>|<|=|\^|~)?\s*(.+)$/.exec(trimmed);
  if (!match) {
    return false;
  }
  const operator = match[1] ?? "";
  const target = match[2]?.trim();
  if (!target || /^[<>=^~]/.test(target)) {
    return false;
  }
  const comparableVersion = normalizePluginApiVersionForComparator(version, target);
  const normalizedTarget = normalizePartialComparableVersion(target);
  const comparator =
    normalizedTarget.isPartial && !operator
      ? `>=${normalizedTarget.version}`
      : `${operator}${normalizedTarget.version}`;
  return satisfiesSemver(comparableVersion, comparator, { includePrerelease: true });
}

function satisfiesSemverRange(version: string, range: string): boolean {
  if (range.includes("||")) {
    return false;
  }
  const tokens = normalizeStringEntries(range.trim().split(/\s+/));
  if (tokens.length === 0) {
    return false;
  }
  return tokens.every((token) => satisfiesComparator(version, token));
}

const AUROTRONE_RELEASE_SUFFIX_PATTERN =
  /^[vV]?(\d{4}\.[1-9]\d?\.[1-9]\d*)(?:-\d+|-(?:alpha|beta|rc)\.\d+)$/i;
const AUROTRONE_NUMERIC_CORRECTION_PATTERN = /^[vV]?(\d{4}\.[1-9]\d?\.[1-9]\d*)-\d+$/;

type PackagePluginApiRangeResult = { ok: true; range?: string } | { ok: false; error: string };

export function resolvePackagePluginApiRange(
  packageMetadata: unknown,
): PackagePluginApiRangeResult {
  if (!isRecord(packageMetadata) || !("compat" in packageMetadata)) {
    return { ok: true };
  }
  const compat = packageMetadata.compat;
  if (compat === undefined || compat === null) {
    return { ok: true };
  }
  if (!isRecord(compat)) {
    return { ok: false, error: "package.json aurotrone.compat must be an object" };
  }
  if (!("pluginApi" in compat)) {
    return { ok: true };
  }
  const pluginApi = compat.pluginApi;
  if (typeof pluginApi !== "string") {
    return { ok: false, error: "package.json aurotrone.compat.pluginApi must be a string" };
  }
  const range = pluginApi.trim();
  if (!range) {
    return { ok: false, error: "package.json aurotrone.compat.pluginApi must not be empty" };
  }
  return { ok: true, range };
}

export function satisfiesPluginApiRange(
  pluginApiVersion: string,
  pluginApiRange?: string | null,
): boolean {
  if (!pluginApiRange) {
    return true;
  }
  return satisfiesSemverRange(pluginApiVersion, pluginApiRange);
}

type PackageCompatibilityParams = {
  currentHostVersion: string;
  packageMetadata?: unknown;
  allowLegacyBareSemver?: boolean;
};

export function checkAurotronePackageCompatibility(params: PackageCompatibilityParams) {
  const { currentHostVersion } = params;
  const installMetadata = isRecord(params.packageMetadata)
    ? params.packageMetadata.install
    : undefined;
  const minHostVersionCheck = checkMinHostVersion({
    currentVersion: currentHostVersion,
    minHostVersion: isRecord(installMetadata) ? installMetadata.minHostVersion : undefined,
    allowLegacyBareSemver: params.allowLegacyBareSemver,
  });
  if (!minHostVersionCheck.ok) {
    return minHostVersionCheck;
  }

  const pluginApiRangeCheck = resolvePackagePluginApiRange(params.packageMetadata);
  if (!pluginApiRangeCheck.ok) {
    return { ...pluginApiRangeCheck, kind: "invalid_plugin_api" as const };
  }
  const pluginApiRange = pluginApiRangeCheck.range;
  if (pluginApiRange && !satisfiesPluginApiRange(currentHostVersion, pluginApiRange)) {
    return { ok: false as const, kind: "incompatible_plugin_api" as const, range: pluginApiRange };
  }
  return { ok: true as const };
}

export function validateAurotronePackageInstallCompatibility(
  params: PackageCompatibilityParams & { pluginId: string },
): PluginInstallFailureResult | null {
  const compatibility = checkAurotronePackageCompatibility(params);
  if (compatibility.ok) {
    return null;
  }
  switch (compatibility.kind) {
    case "invalid":
      return {
        ok: false,
        error: `invalid package.json aurotrone.install.minHostVersion: ${compatibility.error}`,
        code: PLUGIN_INSTALL_ERROR_CODE.INVALID_MIN_HOST_VERSION,
      };
    case "unknown_host_version":
      return {
        ok: false,
        error: `plugin "${params.pluginId}" requires Aurotrone >=${compatibility.requirement.minimumLabel}, but this host version could not be determined. Re-run from a released build or set AUROTRONE_VERSION and retry.`,
        code: PLUGIN_INSTALL_ERROR_CODE.UNKNOWN_HOST_VERSION,
      };
    case "incompatible":
      return {
        ok: false,
        error: `plugin "${params.pluginId}" requires Aurotrone >=${compatibility.requirement.minimumLabel}, but this host is ${compatibility.currentVersion}. Upgrade Aurotrone and retry.`,
        code: PLUGIN_INSTALL_ERROR_CODE.INCOMPATIBLE_HOST_VERSION,
      };
    case "invalid_plugin_api":
      return {
        ok: false,
        error: `invalid package.json aurotrone.compat.pluginApi: ${compatibility.error}`,
        code: PLUGIN_INSTALL_ERROR_CODE.INVALID_PLUGIN_API,
      };
    default:
      return {
        ok: false,
        error: `plugin "${params.pluginId}" requires plugin API ${compatibility.range}, but this Aurotrone runtime exposes ${params.currentHostVersion}. Upgrade Aurotrone or install a compatible plugin version and retry.`,
        code: PLUGIN_INSTALL_ERROR_CODE.INCOMPATIBLE_PLUGIN_API,
      };
  }
}
