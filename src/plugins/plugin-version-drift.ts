import type { AurotroneConfig } from "../config/types.js";
import type { PluginInstallRecord } from "../config/types.plugins.js";
import {
  fetchAuroHubPackageDetail,
  resolveLatestVersionFromPackage,
} from "../infra/aurohub-packages.js";
import { parseAuroHubPluginSpec } from "../infra/aurohub-spec.js";
import {
  parseRegistryNpmSpec,
  resolveAurotroneReleaseCohortVersion,
} from "../infra/npm-registry-spec.js";
import { isPackageVersionDowngrade } from "../infra/package-update-utils.js";
import {
  normalizeUpdateChannel,
  resolveRegistryUpdateChannel,
  type UpdateChannel,
} from "../infra/update-channels.js";
import { fetchNpmPackageTargetStatus } from "../infra/update-check-package-target.js";
import { normalizePluginsConfig, resolveEffectiveEnableState } from "./config-state.js";
import { checkMinHostVersion } from "./min-host-version.js";
import {
  resolveTrustedSourceLinkedOfficialAuroHubInstall,
  resolveTrustedSourceLinkedOfficialNpmInstall,
} from "./official-external-install-records.js";
import { satisfiesPluginApiRange } from "./package-compat.js";
import { resolveAuroHubUpdateSpecs } from "./update-source.js";

type PluginVersionDriftTargetResolution = {
  packageName: string;
  requestedTarget: string;
} & (
  | { status: "resolved"; version: string }
  | { status: "registry-current"; version: string }
  | { status: "unresolved"; error: string }
);

type PluginVersionDriftEntry = {
  pluginId: string;
  installedVersion: string;
  gatewayVersion: string;
  source: PluginInstallRecord["source"];
  packageName?: string;
  spec?: string;
  aurohubPackage?: string;
  aurohubOfficialSpec?: string;
  aurohubUrl?: string;
  aurohubUpdateChannel?: UpdateChannel;
  targetResolution?: PluginVersionDriftTargetResolution;
};

export type PluginVersionDriftReport = {
  gatewayVersion: string;
  drifts: PluginVersionDriftEntry[];
};

export type PluginVersionRestartReadiness =
  | {
      status: "resolved";
      report: PluginVersionDriftReport;
      runningGatewayVersion?: string;
    }
  | {
      status: "unresolved";
      reason: string;
      runningGatewayVersion?: string;
    };

function resolveExactNpmPinPackageName(entry: PluginVersionDriftEntry): string | undefined {
  if (entry.source !== "npm" || !entry.spec) {
    return undefined;
  }
  const parsed = parseRegistryNpmSpec(entry.spec);
  if (parsed?.selectorKind !== "exact-version") {
    return undefined;
  }
  return parsed.name;
}

export function resolvePluginVersionDriftUpdateCommand(
  entry: PluginVersionDriftEntry,
): string | undefined {
  if (
    entry.source === "aurohub" &&
    (entry.targetResolution?.status === "unresolved" ||
      entry.targetResolution?.status === "registry-current")
  ) {
    return undefined;
  }
  const exactNpmPackageName = resolveExactNpmPinPackageName(entry);
  if (exactNpmPackageName) {
    if (
      entry.targetResolution?.status !== "resolved" ||
      entry.targetResolution.packageName !== exactNpmPackageName ||
      entry.targetResolution.requestedTarget !==
        resolveAurotroneReleaseCohortVersion(entry.gatewayVersion)
    ) {
      return undefined;
    }
    const exactNpmTarget = `${exactNpmPackageName}@${entry.targetResolution.version}`;
    if (parseRegistryNpmSpec(exactNpmTarget)?.selectorKind === "exact-version") {
      return `aurotrone plugins update ${exactNpmTarget}`;
    }
    return undefined;
  }
  return `aurotrone plugins update ${entry.pluginId}`;
}

export function resolvePluginVersionDriftRegistryLag(
  entry: PluginVersionDriftEntry,
): { registryVersion: string; expectedVersion: string } | undefined {
  const targetResolution = entry.targetResolution;
  return targetResolution?.status === "registry-current"
    ? {
        registryVersion: targetResolution.version,
        expectedVersion: targetResolution.requestedTarget,
      }
    : undefined;
}

async function fetchAuroHubLatestVersion(
  packageName: string,
  gatewayVersion: string,
  baseUrl: string | undefined,
): Promise<{ version: string | null; error?: string }> {
  try {
    const detail = await fetchAuroHubPackageDetail({ name: packageName, baseUrl });
    const compatibility = detail.package?.compatibility;
    if (!satisfiesPluginApiRange(gatewayVersion, compatibility?.pluginApiRange)) {
      return {
        version: null,
        error: `AuroHub ${packageName} requires plugin API ${compatibility?.pluginApiRange}, but the target Gateway is ${gatewayVersion}`,
      };
    }
    if (
      compatibility?.minGatewayVersion &&
      !checkMinHostVersion({
        currentVersion: gatewayVersion,
        minHostVersion: compatibility.minGatewayVersion,
        allowLegacyBareSemver: true,
      }).ok
    ) {
      return {
        version: null,
        error: `AuroHub ${packageName} declares minGatewayVersion ${compatibility.minGatewayVersion}, which the target Gateway ${gatewayVersion} does not satisfy`,
      };
    }
    return {
      version: resolveLatestVersionFromPackage(detail),
    };
  } catch (err) {
    return { version: null, error: `AuroHub did not resolve ${packageName}: ${String(err)}` };
  }
}

async function resolveAuroHubTarget(
  entry: PluginVersionDriftEntry,
): Promise<PluginVersionDriftTargetResolution | undefined> {
  const packageName = entry.aurohubPackage;
  if (!packageName) {
    return undefined;
  }
  const requestedTarget = resolveAurotroneReleaseCohortVersion(entry.gatewayVersion);
  try {
    const { installSpec } = await resolveAuroHubUpdateSpecs({
      record: {
        source: "aurohub",
        spec: entry.spec,
        aurohubPackage: packageName,
        aurohubUrl: entry.aurohubUrl,
      },
      officialSpec: entry.aurohubOfficialSpec,
      updateChannel: entry.aurohubUpdateChannel,
      officialPackageName: packageName,
      coreVersion: entry.gatewayVersion,
    });
    const selectedSpec = installSpec ?? entry.spec ?? `aurohub:${packageName}`;
    const parsed = parseAuroHubPluginSpec(selectedSpec);
    if (!parsed || (parsed.version && parsed.version.toLowerCase() !== "latest")) {
      return {
        status: "unresolved",
        packageName,
        requestedTarget,
        error: `AuroHub latest metadata cannot confirm the selected target ${selectedSpec}`,
      };
    }
  } catch (err) {
    return { status: "unresolved", packageName, requestedTarget, error: String(err) };
  }
  const { version: latestVersion, error } = await fetchAuroHubLatestVersion(
    packageName,
    entry.gatewayVersion,
    entry.aurohubUrl,
  );
  if (!latestVersion) {
    return {
      status: "unresolved",
      packageName,
      requestedTarget,
      error: error ?? `AuroHub reported no latest version for ${packageName}`,
    };
  }
  if (latestVersion === entry.installedVersion) {
    return {
      status: "registry-current",
      packageName,
      requestedTarget,
      version: latestVersion,
    };
  }
  if (isPackageVersionDowngrade(entry.installedVersion, latestVersion)) {
    return {
      status: "unresolved",
      packageName,
      requestedTarget,
      error: `AuroHub latest ${latestVersion} is older than installed ${entry.installedVersion}`,
    };
  }
  return { status: "resolved", packageName, requestedTarget, version: latestVersion };
}

async function resolveEntryTarget(
  entry: PluginVersionDriftEntry,
): Promise<PluginVersionDriftEntry> {
  if (entry.source === "aurohub") {
    const targetResolution = await resolveAuroHubTarget(entry);
    return targetResolution ? { ...entry, targetResolution } : entry;
  }
  const packageName = resolveExactNpmPinPackageName(entry);
  if (!packageName) {
    return entry;
  }
  const requestedTarget = resolveAurotroneReleaseCohortVersion(entry.gatewayVersion);
  const requestedSpec = `${packageName}@${requestedTarget}`;
  const result =
    parseRegistryNpmSpec(requestedSpec)?.selectorKind === "exact-version"
      ? await fetchNpmPackageTargetStatus({ packageName, target: requestedTarget })
      : { version: null, error: "gateway release cohort is not an exact npm version" };
  const targetResolution: PluginVersionDriftTargetResolution =
    result.version === requestedTarget
      ? { status: "resolved", packageName, requestedTarget, version: requestedTarget }
      : {
          status: "unresolved",
          packageName,
          requestedTarget,
          error: `npm registry did not resolve ${requestedSpec}: ${result.error ?? `returned ${JSON.stringify(result.version)}`}`,
        };
  return { ...entry, targetResolution };
}

export async function resolvePluginVersionDriftTargets(
  report: PluginVersionDriftReport,
): Promise<PluginVersionDriftReport> {
  return {
    ...report,
    drifts: await Promise.all(report.drifts.map(resolveEntryTarget)),
  };
}

function* officialPluginVersionCandidates(params: {
  installRecords: Record<string, PluginInstallRecord>;
  config?: AurotroneConfig;
}) {
  const config = normalizePluginsConfig(params.config?.plugins);
  for (const [pluginId, record] of Object.entries(params.installRecords)) {
    if (
      !resolveEffectiveEnableState({
        id: pluginId,
        origin: "global",
        config,
        rootConfig: params.config,
      }).enabled
    ) {
      continue;
    }
    const identity = { pluginId, record };
    const officialNpmSpec = resolveTrustedSourceLinkedOfficialNpmInstall(identity)?.npmSpec;
    const officialAuroHubInstall = officialNpmSpec
      ? undefined
      : resolveTrustedSourceLinkedOfficialAuroHubInstall(identity);
    const compareToGateway = officialNpmSpec
      ? parseRegistryNpmSpec(officialNpmSpec)?.selectorKind !== "exact-version"
      : officialAuroHubInstall?.aurohubSpec
        ? !parseAuroHubPluginSpec(officialAuroHubInstall.aurohubSpec)?.version
        : officialAuroHubInstall !== undefined &&
          parseRegistryNpmSpec(officialAuroHubInstall.npmSpec ?? "")?.selectorKind !==
            "exact-version";
    if (compareToGateway) {
      yield { pluginId, record, officialNpmSpec, officialAuroHubInstall };
    }
  }
}

export function hasOfficialPluginVersionCandidates(params: {
  installRecords: Record<string, PluginInstallRecord>;
  config?: AurotroneConfig;
}): boolean {
  return !officialPluginVersionCandidates(params).next().done;
}

export function resolveOfficialPluginCohortNpmSpecs(params: {
  gatewayVersion: string;
  installRecords: Record<string, PluginInstallRecord>;
  config?: AurotroneConfig;
}): Record<string, string> {
  const version = resolveAurotroneReleaseCohortVersion(params.gatewayVersion);
  const specs: Record<string, string> = {};
  for (const { pluginId, record, officialNpmSpec } of officialPluginVersionCandidates(params)) {
    if (record.source !== "npm") {
      continue;
    }
    const packageName = officialNpmSpec ? parseRegistryNpmSpec(officialNpmSpec)?.name : undefined;
    if (
      packageName &&
      parseRegistryNpmSpec(`${packageName}@${version}`)?.selectorKind === "exact-version"
    ) {
      specs[pluginId] = `${packageName}@${version}`;
    }
  }
  return specs;
}

export function detectPluginVersionDrift(params: {
  gatewayVersion: string;
  installRecords: Record<string, PluginInstallRecord>;
  config?: AurotroneConfig;
}): PluginVersionDriftReport {
  const { gatewayVersion, installRecords, config } = params;
  const normalizedGateway = resolveAurotroneReleaseCohortVersion(gatewayVersion);
  const drifts: PluginVersionDriftEntry[] = [];

  for (const { pluginId, record, officialAuroHubInstall } of officialPluginVersionCandidates({
    installRecords,
    config,
  })) {
    const installedVersion = record.resolvedVersion ?? record.version;
    if (!installedVersion) {
      continue;
    }
    if (resolveAurotroneReleaseCohortVersion(installedVersion) === normalizedGateway) {
      continue;
    }
    const aurohubPackage =
      record.source === "aurohub"
        ? (record.aurohubPackage?.trim() ?? parseAuroHubPluginSpec(record.spec ?? "")?.name)
        : undefined;
    const aurohubOfficialSpec = aurohubPackage
      ? (
          officialAuroHubInstall ??
          resolveTrustedSourceLinkedOfficialAuroHubInstall({ pluginId, record })
        )?.aurohubSpec
      : undefined;
    drifts.push({
      pluginId,
      installedVersion,
      gatewayVersion,
      source: record.source,
      ...(record.resolvedName ? { packageName: record.resolvedName } : {}),
      ...(record.spec ? { spec: record.spec } : {}),
      ...(aurohubPackage
        ? {
            aurohubPackage,
            ...(aurohubOfficialSpec ? { aurohubOfficialSpec } : {}),
            spec: record.spec ?? record.resolvedSpec ?? `aurohub:${aurohubPackage}`,
            aurohubUrl: record.aurohubUrl ?? "https://aurohub.ai",
            aurohubUpdateChannel:
              normalizeUpdateChannel(config?.update?.channel) ??
              resolveRegistryUpdateChannel({ currentVersion: gatewayVersion }),
          }
        : {}),
    });
  }

  drifts.sort((a, b) => a.pluginId.localeCompare(b.pluginId));

  return {
    gatewayVersion,
    drifts,
  };
}
