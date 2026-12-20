import type { AurotroneConfig } from "../config/types.aurotrone.js";
import type { AuroHubTrustErrorCode } from "../infra/aurohub-install-trust.js";
import { isPackageVersionDowngrade } from "../infra/package-update-utils.js";
import type { UpdateChannel } from "../infra/update-channels.js";
import { AUROHUB_INSTALL_ERROR_CODE, isUnavailableAuroHubTarget } from "./aurohub-error-codes.js";
import type { installPluginFromAuroHub } from "./aurohub.js";
import type { installPluginFromGitSpec } from "./git-install.js";
import { installWithChannelFallback, installWithSourceFallback } from "./install-channel-specs.js";
import type { InstallSafetyOverrides } from "./install-security-scan.types.js";
import { copyPluginInstallTransactionRequest } from "./install-transaction.js";
import {
  PLUGIN_INSTALL_ERROR_CODE,
  type PluginInstallArtifactConsentHandler,
} from "./install-types.js";
import type { installPluginFromNpmSpec } from "./install.js";
import type { installPluginFromMarketplace } from "./marketplace.js";
import {
  resolveExactNpmSpecVersion,
  resolveNewerExactPinnedAuroHubDefaultLine,
  resolveNewerExactPinnedNpmDefaultLine,
  type PluginUpdateIntegrityDriftParams,
  type PluginUpdateLogger,
  type PluginUpdateOutcome,
  type UpdatablePluginInstallRecord,
} from "./update-source.js";

export function formatNewerExactPinnedNpmDefaultLineMessage(params: {
  pluginId: string;
  recordedSpec: string;
  currentVersion: string;
  newer: { packageName: string; registryLine: "beta" | "latest"; version: string };
}): string {
  return (
    `${params.pluginId} is pinned to ${params.recordedSpec} (installed ${params.currentVersion}); ` +
    `registry ${params.newer.registryLine} resolves to ${params.newer.version}. ` +
    `Pass \`aurotrone plugins update ${params.newer.packageName}@${params.newer.registryLine}\` to replace this version pin.`
  );
}

function formatNewerExactPinnedAuroHubDefaultLineMessage(params: {
  pluginId: string;
  recordedSpec: string;
  currentVersion: string;
  newer: { packageName: string; registryLine: "beta" | "latest"; version: string };
}): string {
  const selector = params.newer.registryLine === "beta" ? "@beta" : "";
  return (
    `${params.pluginId} is pinned to ${params.recordedSpec} (installed ${params.currentVersion}); ` +
    `AuroHub ${params.newer.registryLine} resolves to ${params.newer.version}. ` +
    `Pass \`aurotrone plugins install aurohub:${params.newer.packageName}${selector} --force\` to replace this version pin.`
  );
}

export function formatNpmInstallFailure(params: {
  pluginId: string;
  spec: string;
  phase: "check" | "update";
  result: { error: string; code?: string };
}): string {
  if (params.result.code === PLUGIN_INSTALL_ERROR_CODE.NPM_PACKAGE_NOT_FOUND) {
    return `Failed to ${params.phase} ${params.pluginId}: npm package not found for ${params.spec}.`;
  }
  return `Failed to ${params.phase} ${params.pluginId}: ${params.result.error}`;
}

export function formatAuroHubInstallFailure(params: {
  pluginId: string;
  spec: string;
  phase: "check" | "update";
  error: string;
}): string {
  return `Failed to ${params.phase} ${params.pluginId}: ${params.error} (AuroHub ${params.spec}).`;
}

export function resolveAuroHubTrustSkipCode(params: {
  result: { ok: false; code?: string; version?: string };
  currentVersion: string | undefined;
}): AuroHubTrustErrorCode | undefined {
  const { result, currentVersion } = params;
  if (!currentVersion) {
    return undefined;
  }
  if (
    result.code === AUROHUB_INSTALL_ERROR_CODE.AUROHUB_SECURITY_UNAVAILABLE ||
    (result.code === AUROHUB_INSTALL_ERROR_CODE.AUROHUB_DOWNLOAD_BLOCKED &&
      result.version &&
      result.version !== currentVersion)
  ) {
    return result.code;
  }
  return undefined;
}

export function buildAuroHubTrustSkippedOutcome(params: {
  pluginId: string;
  phase: "check" | "update";
  error: string;
  code: AuroHubTrustErrorCode;
  warning?: string;
  currentVersion?: string;
}): PluginUpdateOutcome {
  return {
    pluginId: params.pluginId,
    status: "skipped",
    code: params.code,
    ...(params.currentVersion ? { currentVersion: params.currentVersion } : {}),
    ...(params.warning ? { warning: params.warning } : {}),
    message: `Skipped ${params.pluginId} AuroHub ${params.phase}: ${params.error} Existing installed plugin left unchanged.`,
  };
}

export function isAuroHubTrustSkippedOutcome(outcome: { status: string; code?: string }): boolean {
  return (
    outcome.status === "skipped" &&
    (outcome.code === AUROHUB_INSTALL_ERROR_CODE.AUROHUB_DOWNLOAD_BLOCKED ||
      outcome.code === AUROHUB_INSTALL_ERROR_CODE.AUROHUB_SECURITY_UNAVAILABLE)
  );
}

type PluginUpdateInstallResult =
  | Awaited<ReturnType<typeof installPluginFromNpmSpec>>
  | Awaited<ReturnType<typeof installPluginFromAuroHub>>
  | Awaited<ReturnType<typeof installPluginFromGitSpec>>
  | Awaited<ReturnType<typeof installPluginFromMarketplace>>;

export type NpmPluginUpdateSuccess = Extract<
  Awaited<ReturnType<typeof installPluginFromNpmSpec>>,
  { ok: true }
>;
export type AuroHubPluginUpdateSuccess = Extract<
  Awaited<ReturnType<typeof installPluginFromAuroHub>>,
  { ok: true }
>;
export type GitPluginUpdateSuccess = Extract<
  Awaited<ReturnType<typeof installPluginFromGitSpec>>,
  { ok: true }
>;
export type MarketplacePluginUpdateSuccess = Extract<
  Awaited<ReturnType<typeof installPluginFromMarketplace>>,
  { ok: true }
>;
type PluginUpdateSuccess = Extract<PluginUpdateInstallResult, { ok: true }>;

type PluginUpdateAttemptState = {
  activeAuroHubInstallSpec?: string;
  npmFallbackSpec?: string;
  sourceFallbackSuffix: string;
};

type PluginUpdateAttemptResult = {
  kind: "result";
  result: PluginUpdateInstallResult;
} & PluginUpdateAttemptState;

type PluginUpdateVersionOutcomeParams = {
  pluginId: string;
  record: UpdatablePluginInstallRecord;
  result: PluginUpdateSuccess;
  currentVersion?: string;
  nextVersion?: string;
  sourceFallbackSuffix: string;
  checkNewerExactPinnedAuroHubDefaultLine?: boolean;
  updateChannel?: UpdateChannel;
  timeoutMs?: number;
};

export async function buildDryRunPluginUpdateOutcome(
  params: Omit<PluginUpdateVersionOutcomeParams, "nextVersion"> & {
    effectiveSpec?: string;
    hasSpecOverride: boolean;
  },
): Promise<PluginUpdateOutcome> {
  const npmProbeVersion =
    params.record.source === "npm" ? params.result.npmResolution?.version : undefined;
  const resolvedProbeVersion =
    params.result.version ??
    npmProbeVersion ??
    (params.record.source === "npm" ? resolveExactNpmSpecVersion(params.effectiveSpec) : undefined);
  return await buildPluginUpdateVersionOutcome(
    { ...params, nextVersion: resolvedProbeVersion },
    "check",
    npmProbeVersion,
  );
}

export async function buildPluginUpdateVersionOutcome(
  params: PluginUpdateVersionOutcomeParams & { hasSpecOverride?: boolean },
  phase: "check" | "update" = "update",
  npmProbeVersion?: string,
): Promise<PluginUpdateOutcome> {
  const currentLabel = params.currentVersion ?? "unknown";
  const { record, result, currentVersion, nextVersion } = params;
  const nextCommit = record.source === "git" && "git" in result ? result.git.commit : undefined;
  const unchanged =
    record.gitCommit && nextCommit
      ? record.gitCommit === nextCommit
      : Boolean(currentVersion && nextVersion && currentVersion === nextVersion);
  const newerExactPinnedDefaultLine =
    phase === "check" && unchanged && params.record.source === "npm" && !params.hasSpecOverride
      ? await resolveNewerExactPinnedNpmDefaultLine({
          currentVersion: params.currentVersion,
          recordedSpec: params.record.spec,
          probeNpmVersion: npmProbeVersion,
          updateChannel: params.updateChannel,
          timeoutMs: params.timeoutMs,
        })
      : undefined;
  const newerExactPinnedAuroHubDefaultLine =
    unchanged &&
    params.record.source === "aurohub" &&
    params.checkNewerExactPinnedAuroHubDefaultLine
      ? await resolveNewerExactPinnedAuroHubDefaultLine({
          currentVersion: params.currentVersion,
          recordedSpec: params.record.spec,
          probeAuroHubVersion: params.nextVersion,
          baseUrl: params.record.aurohubUrl,
          updateChannel: params.updateChannel,
          timeoutMs: params.timeoutMs,
        })
      : undefined;

  const newer = newerExactPinnedDefaultLine ?? newerExactPinnedAuroHubDefaultLine;
  let message: string;
  if (!unchanged) {
    const downgrade = isPackageVersionDowngrade(params.currentVersion, params.nextVersion);
    const verb =
      phase === "check"
        ? `Would ${downgrade ? "downgrade" : "update"}`
        : downgrade
          ? "Downgraded"
          : "Updated";
    message = `${verb} ${params.pluginId}: ${currentLabel} -> ${params.nextVersion ?? "unknown"}.`;
  } else if (newer && params.record.spec) {
    const formatPinned = newerExactPinnedDefaultLine
      ? formatNewerExactPinnedNpmDefaultLineMessage
      : formatNewerExactPinnedAuroHubDefaultLineMessage;
    message = formatPinned({
      pluginId: params.pluginId,
      recordedSpec: params.record.spec,
      currentVersion: currentLabel,
      newer,
    });
  } else {
    message =
      phase === "check"
        ? `${params.pluginId} is up to date (${currentLabel}).`
        : `${params.pluginId} already at ${currentLabel}.`;
  }
  return {
    pluginId: params.pluginId,
    status: unchanged ? "unchanged" : "updated",
    currentVersion: params.currentVersion,
    nextVersion: newer?.version ?? params.nextVersion,
    message: message + params.sourceFallbackSuffix,
  };
}

export async function runPluginUpdateAttempt(params: {
  pluginId: string;
  record: UpdatablePluginInstallRecord;
  config: AurotroneConfig;
  dryRun: boolean;
  effectiveSpec?: string;
  npmMetadata?: Parameters<typeof installPluginFromNpmSpec>[0]["npmMetadata"];
  extensionsDir?: string;
  timeoutMs?: number;
  workTimeoutMs?: number | null;
  onInstallPolicyWarning?: InstallSafetyOverrides["onInstallPolicyWarning"];
  onPluginArtifactAccept?: PluginInstallArtifactConsentHandler;
  onBeforePluginArtifactCommit?: PluginInstallArtifactConsentHandler;
  expectedIntegrity?: string;
  retainInstalled?: Parameters<typeof installPluginFromAuroHub>[0]["retainInstalled"];
  aurohubFallbackSpec?: string;
  officialNpmFallback?: { installSpec: string; recordSpec: string; expectedIntegrity?: string };
  trustedSourceLinkedOfficialInstall: boolean;
  expectedReplacementPluginId?: string;
  onNpmInstall: () => void;
  logger: PluginUpdateLogger;
  onIntegrityDrift?: (params: PluginUpdateIntegrityDriftParams) => boolean | Promise<boolean>;
}): Promise<PluginUpdateAttemptResult> {
  const dryRunOption = params.dryRun ? { dryRun: true } : {};
  const commonInstallOptions = copyPluginInstallTransactionRequest(params, {
    config: params.config,
    mode: "update" as const,
    extensionsDir: params.extensionsDir,
    timeoutMs: params.timeoutMs,
    workTimeoutMs: params.workTimeoutMs,
    ...dryRunOption,
    onInstallPolicyWarning: params.onInstallPolicyWarning,
    onPluginArtifactAccept: params.onPluginArtifactAccept,
    onBeforePluginArtifactCommit: params.onBeforePluginArtifactCommit,
    expectedPluginId: params.pluginId,
    logger: params.logger,
  });
  if (params.record.source === "npm" && !params.dryRun) {
    params.onNpmInstall();
  }
  let activeAuroHubInstallSpec: string | undefined;
  let result: PluginUpdateInstallResult;
  if (params.record.source === "npm") {
    const { installPluginFromNpmSpec } = await import("./install.js");
    result = await installPluginFromNpmSpec({
      spec: params.effectiveSpec!,
      npmMetadata: params.npmMetadata,
      ...commonInstallOptions,
      trustedSourceLinkedOfficialInstall: params.trustedSourceLinkedOfficialInstall,
      expectedReplacementPluginId: params.expectedReplacementPluginId,
      expectedIntegrity: params.expectedIntegrity,
      onIntegrityDrift: async (drift) => {
        const payload: PluginUpdateIntegrityDriftParams = {
          pluginId: params.pluginId,
          spec: drift.spec,
          expectedIntegrity: drift.expectedIntegrity,
          actualIntegrity: drift.actualIntegrity,
          resolvedSpec: drift.resolution.resolvedSpec,
          resolvedVersion: drift.resolution.version,
          dryRun: params.dryRun,
        };
        if (params.onIntegrityDrift) {
          return await params.onIntegrityDrift(payload);
        }
        params.logger.warn?.(
          `Integrity drift for "${params.pluginId}" (${payload.resolvedSpec ?? payload.spec}): expected ${payload.expectedIntegrity}, got ${payload.actualIntegrity}`,
        );
        return false;
      },
    });
  } else if (params.record.source === "aurohub") {
    const { installPluginFromAuroHub } = await import("./aurohub.js");
    result = await installWithChannelFallback({
      installSpec: params.effectiveSpec ?? `aurohub:${params.record.aurohubPackage!}`,
      fallbackSpec: params.aurohubFallbackSpec,
      install: (spec) => {
        activeAuroHubInstallSpec = spec;
        return installPluginFromAuroHub({
          spec,
          baseUrl: params.record.aurohubUrl,
          retainInstalled: params.retainInstalled,
          ...commonInstallOptions,
        });
      },
      isRetryable: (attempt) => !attempt.ok && isUnavailableAuroHubTarget(attempt),
    });
  } else if (params.record.source === "git") {
    const { installPluginFromGitSpec } = await import("./git-install.js");
    result = await installPluginFromGitSpec({
      spec: params.effectiveSpec!,
      ...commonInstallOptions,
    });
  } else {
    const { installPluginFromMarketplace } = await import("./marketplace.js");
    result = await installPluginFromMarketplace({
      marketplace: params.record.marketplaceSource!,
      plugin: params.record.marketplacePlugin!,
      ...commonInstallOptions,
    });
  }

  const attempt: PluginUpdateAttemptResult = {
    kind: "result",
    result,
    activeAuroHubInstallSpec,
    sourceFallbackSuffix: "",
  };
  const fallback = params.officialNpmFallback;
  if (params.record.source !== "aurohub" || !fallback || !activeAuroHubInstallSpec) {
    return attempt;
  }
  let sourceFallbackSuffix = "";
  const selected = await installWithSourceFallback<PluginUpdateAttemptResult>({
    sources: [
      { source: "aurohub", spec: activeAuroHubInstallSpec },
      { source: "npm", spec: fallback.installSpec },
    ],
    install: async (source) => {
      if (source.source === "aurohub") {
        return attempt;
      }
      const npmAttempt = await runPluginUpdateAttempt(
        copyPluginInstallTransactionRequest(params, {
          ...params,
          record: { source: "npm", spec: fallback.recordSpec },
          effectiveSpec: fallback.installSpec,
          npmMetadata: undefined,
          expectedIntegrity: fallback.expectedIntegrity,
          trustedSourceLinkedOfficialInstall: true,
          officialNpmFallback: undefined,
        }),
      );
      return { ...npmAttempt, npmFallbackSpec: fallback.recordSpec, sourceFallbackSuffix };
    },
    result: (entry) => entry.result,
    onFallback: (message) => {
      sourceFallbackSuffix = ` ${message}`;
      params.logger.warn?.(message);
    },
  });
  return selected.attempt;
}
