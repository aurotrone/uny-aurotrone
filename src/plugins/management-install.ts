import { uniqueStrings } from "@aurotrone/normalization-core/string-normalization";
import type { AurotroneConfig } from "../config/types.aurotrone.js";
import type { PluginInstallRecord } from "../config/types.plugins.js";
import { composeConfigWriteAssertions } from "../config/write-authority.js";
import { isDefaultAuroHubBaseUrl, resolveAuroHubBaseUrl } from "../infra/aurohub-client.js";
import { parseAuroHubPluginSpec } from "../infra/aurohub-spec.js";
import {
  buildNpmResolutionFields,
  parseRegistryNpmSpec,
  type NpmSpecResolution,
} from "../infra/npm-registry-spec.js";
import { normalizeUpdateChannel, resolveRegistryUpdateChannel } from "../infra/update-channels.js";
import type { RuntimeEnv } from "../runtime.js";
import type { InstallPolicySource } from "../security/install-policy.js";
import { resolveCompatibilityHostVersion, VERSION } from "../version.js";
import { installBundledPluginSource } from "./bundled-install.js";
import type { BundledPluginSource } from "./bundled-sources.js";
import {
  prepareManagedPluginArtifactConsentHandler,
  type PluginCapabilityConsentAcknowledgment,
  type PluginCapabilityConsentHandler,
} from "./capability-consent.js";
import { isUnavailableAuroHubTarget } from "./aurohub-error-codes.js";
import {
  buildAuroHubPluginInstallRecordFields,
  type AuroHubPluginInstallRecordFields,
} from "./aurohub-install-records.js";
import { installPluginFromAuroHub } from "./aurohub.js";
import { installPluginFromGitSpec } from "./git-install.js";
import {
  installWithChannelFallback,
  installWithSourceFallback,
  NpmChannelResolutionError,
  type PluginInstallSource,
  resolveAuroHubInstallSpecsForUpdateChannel,
  resolveNpmInstallSpecsForUpdateChannel,
} from "./install-channel-specs.js";
import type { ConfigSnapshotForInstallPersist } from "./install-config-mutation.js";
import { resolveDefaultPluginExtensionsDir } from "./install-paths.js";
import { persistPluginInstall } from "./install-persistence.js";
import type { PluginInstallRuntimeDeferral } from "./install-runtime-batch.js";
import type { InstallSafetyOverrides } from "./install-security-scan.js";
import type { InstallPolicyWarningDetails } from "./install-security-scan.types.js";
import {
  requestDeferredPluginInstall,
  takePluginInstallTransaction,
} from "./install-transaction.js";
import {
  type InstallPluginResult,
  isUnavailableNpmTarget,
  PLUGIN_INSTALL_ERROR_CODE,
  type PluginInstallArtifactConsentRequest,
  type PluginInstallLogger,
} from "./install-types.js";
import {
  installPluginFromNpmPackArchive,
  installPluginFromNpmSpec,
  installPluginFromPath,
} from "./install.js";
import type { PluginLifecycleRuntimeApply } from "./lifecycle.js";
import { installPluginFromMarketplace } from "./marketplace.js";
import { getOfficialExternalPluginCatalogEntryForPackage } from "./official-external-plugin-catalog.js";
import { withPluginLifecycleLeaseAsync } from "./plugin-lifecycle-lease.js";

export type ManagedPluginSourceInstallRequest =
  | {
      source: "local";
      path: string;
      recordPath?: string;
      expectedIntegrity?: string;
      policySource?: InstallPolicySource;
      recordSource: "archive" | "path";
      mode: "install" | "update";
      link?: boolean;
      bundledOrigin?: true;
      successMessage?: string;
    }
  | {
      source: "npm-pack";
      archivePath: string;
      mode: "install" | "update";
    }
  | { source: "git"; spec: string; mode: "install" | "update" }
  | {
      source: "marketplace";
      marketplace: string;
      plugin: string;
      mode: "install" | "update";
    }
  | {
      source: "aurohub";
      aurohubUrl?: string;
      spec: string;
      recordSpec?: string;
      mode?: "install" | "update";
      expectedPluginId?: string;
      expectedIntegrity?: string;
      trustedSourceLinkedOfficialInstall?: true;
      confirmInstall?: NonNullable<
        Parameters<typeof installPluginFromAuroHub>[0]["confirmInstall"]
      >;
    }
  | {
      source: "bundled";
      rawSpec: string;
      bundledSource: BundledPluginSource;
      warning?: string;
    }
  | {
      source: "official";
      aurohubUrl?: string;
      spec: string;
      installSources: PluginInstallSource[];
      expectedPluginId?: string;
      mode: "install" | "update";
      pin?: boolean;
    }
  | {
      source: "npm";
      spec: string;
      recordSpec?: string;
      mode: "install" | "update";
      pin?: boolean;
      expectedPluginId?: string;
      expectedIntegrity?: string;
      trustedSourceLinkedOfficialInstall?: boolean;
    };

type ManagedPluginSourceInstallResult =
  | {
      ok: true;
      pluginId: string;
      config: AurotroneConfig;
      warnings?: string[];
      targetDir?: string;
      version?: string;
      npmResolution?: NpmSpecResolution;
      aurohub?: AuroHubPluginInstallRecordFields;
    }
  | {
      ok: false;
      error: string;
      code?: string;
      version?: string;
      warning?: string;
      installPolicyWarning?: InstallPolicyWarningDetails;
      installSource?: PluginInstallSource;
    };

type SourceInstallerResult =
  | InstallPluginResult
  | Extract<ManagedPluginSourceInstallResult, { ok: false }>;

async function resolveOfficialManagedInstallSpec(params: {
  request: Extract<ManagedPluginSourceInstallRequest, { source: "npm" | "aurohub" }>;
  config: AurotroneConfig;
}): Promise<Awaited<ReturnType<typeof resolveAuroHubInstallSpecsForUpdateChannel>> | null> {
  const { request } = params;
  const trustedSourceLinkedOfficialInstall = request.trustedSourceLinkedOfficialInstall === true;
  if (
    !trustedSourceLinkedOfficialInstall &&
    (request.source === "npm" || !isDefaultAuroHubBaseUrl(request.aurohubUrl))
  ) {
    return null;
  }
  if (request.expectedIntegrity && !(request.source === "aurohub" && request.recordSpec)) {
    return null;
  }
  const packageName =
    request.source === "aurohub"
      ? parseAuroHubPluginSpec(request.spec)?.name
      : parseRegistryNpmSpec(request.spec)?.name;
  if (
    !packageName ||
    (!trustedSourceLinkedOfficialInstall &&
      !getOfficialExternalPluginCatalogEntryForPackage(packageName))
  ) {
    return null;
  }
  const updateChannel = resolveRegistryUpdateChannel({
    configChannel: normalizeUpdateChannel(params.config.update?.channel),
    currentVersion: VERSION,
  });
  if (request.source === "npm" && updateChannel !== "beta" && updateChannel !== "extended-stable") {
    return null;
  }
  const aurohub =
    request.source === "aurohub"
      ? await resolveAuroHubInstallSpecsForUpdateChannel({
          spec: request.recordSpec ?? request.spec,
          updateChannel,
          baseUrl: request.aurohubUrl,
          officialPackageName: packageName,
          coreVersion: resolveCompatibilityHostVersion(),
          preferCoreVersion: true,
        })
      : undefined;
  const specs =
    aurohub ??
    (await resolveNpmInstallSpecsForUpdateChannel({
      spec: request.spec,
      updateChannel,
      officialPackageName: packageName,
      coreVersion: VERSION,
    }));
  return specs.installSpec === request.spec || specs.installSpec === request.recordSpec
    ? null
    : {
        ...specs,
        fallbackSpec:
          updateChannel === "stable" && aurohub?.fallbackSpec ? request.spec : undefined,
      };
}

type ManagedPluginSourceInstallParams = {
  request: ManagedPluginSourceInstallRequest;
  snapshot: ConfigSnapshotForInstallPersist;
  enable?: boolean;
  replaceUninstallMarker?: boolean;
  env?: NodeJS.ProcessEnv;
  logger?: PluginInstallLogger & { terminalLinks?: boolean };
  safetyOverrides?: InstallSafetyOverrides;
  runtime?: Pick<RuntimeEnv, "log">;
  invalidateRuntimeCache?: boolean;
  acknowledgeCapabilities?: PluginCapabilityConsentAcknowledgment;
  onCapabilityConsent?: PluginCapabilityConsentHandler;
  requireCapabilityConsent?: boolean;
  requireAuroHubTrust?: boolean;
  applyRuntime?: PluginLifecycleRuntimeApply;
  deferRuntime?: PluginInstallRuntimeDeferral;
  beforePersistentApply?: () => void;
  onBeforePluginArtifactCommit?: (
    artifact: PluginInstallArtifactConsentRequest,
    config: AurotroneConfig,
  ) => void | Promise<void>;
  beforePersistentEffect?: () => void | Promise<void>;
};

export type ManagedPluginInstallOptions = Omit<
  ManagedPluginSourceInstallParams,
  | "request"
  | "snapshot"
  | "acknowledgeCapabilities"
  | "enable"
  | "replaceUninstallMarker"
  | "requireAuroHubTrust"
> & {
  templateManaged?: boolean;
  snapshot?: ConfigSnapshotForInstallPersist;
  signal?: AbortSignal;
  confirmInstall?: (warning?: string) => Promise<boolean>;
  localArtifact?: { sourcePath: string; integrity: string; policySource: InstallPolicySource };
};

export async function installManagedPluginSource(
  input: ManagedPluginSourceInstallParams,
): Promise<ManagedPluginSourceInstallResult> {
  const request =
    input.request.source === "aurohub" || input.request.source === "official"
      ? {
          ...input.request,
          aurohubUrl: resolveAuroHubBaseUrl(input.request.aurohubUrl, input.env),
        }
      : input.request;
  return await withPluginLifecycleLeaseAsync({ env: input.env }, async (lease) => {
    const assertCurrent = lease.assertCurrent;
    const prepareSettlement = () => lease.assertOwned();
    const params = {
      ...input,
      request,
      beforePersistentApply: composeConfigWriteAssertions(
        input.beforePersistentApply,
        assertCurrent,
      ),
      beforePersistentEffect: async () => {
        await input.beforePersistentEffect?.();
        await lease.assertOwned();
      },
    };
    if (request.source === "official") {
      const { attempt: installAttempt, source: installedSource } = await installWithSourceFallback({
        sources: request.pin
          ? request.installSources.filter((source) => source.source === "npm")
          : request.installSources,
        install: async (source) => {
          const aurohub = source.source === "aurohub" ? parseAuroHubPluginSpec(source.spec) : null;
          return await installManagedPluginSource({
            ...params,
            request: {
              source: source.source,
              spec: source.spec,
              ...(aurohub ? { recordSpec: `aurohub:${aurohub.name}` } : {}),
              mode: request.mode,
              expectedPluginId: request.expectedPluginId,
              trustedSourceLinkedOfficialInstall: true,
              ...(source.source === "aurohub" ? { aurohubUrl: request.aurohubUrl } : {}),
              ...(source.expectedIntegrity ? { expectedIntegrity: source.expectedIntegrity } : {}),
              ...(source.source === "npm" && request.pin ? { pin: true } : {}),
            },
          });
        },
        result: (attempt) => attempt,
        onFallback: (message) => params.logger?.warn?.(message),
      });
      return installAttempt.ok
        ? installAttempt
        : { ...installAttempt, installSource: installedSource };
    }
    if (request.source !== "npm" && request.source !== "aurohub") {
      return await installResolvedManagedPluginSource(
        { ...params, request },
        assertCurrent,
        prepareSettlement,
      );
    }
    let specs: Awaited<ReturnType<typeof resolveOfficialManagedInstallSpec>>;
    try {
      specs = await resolveOfficialManagedInstallSpec({
        request,
        config: params.snapshot.config,
      });
    } catch (error) {
      if (!(error instanceof NpmChannelResolutionError)) {
        throw error;
      }
      return { ok: false, error: error.message, code: error.code };
    }
    if (!specs) {
      return await installResolvedManagedPluginSource(
        { ...params, request },
        assertCurrent,
        prepareSettlement,
      );
    }
    const isUnavailableTarget =
      request.source === "aurohub" ? isUnavailableAuroHubTarget : isUnavailableNpmTarget;
    const install = (spec: string) =>
      installResolvedManagedPluginSource(
        {
          ...params,
          request: {
            ...request,
            spec,
            recordSpec: request.recordSpec ?? request.spec,
            expectedIntegrity: spec === request.spec ? request.expectedIntegrity : undefined,
          },
        },
        assertCurrent,
        prepareSettlement,
      );
    const result =
      request.source === "npm"
        ? await install(specs.installSpec)
        : await installWithChannelFallback({
            ...specs,
            install,
            isRetryable: (attempt) => !attempt.ok && isUnavailableAuroHubTarget(attempt),
          });
    if (result.ok || !isUnavailableTarget(result)) {
      return result;
    }
    return {
      ...result,
      code: PLUGIN_INSTALL_ERROR_CODE.RELEASE_COHORT_UNAVAILABLE,
      error: `No ${specs.installSpec} release is published for this gateway. Installing ${request.spec} would resolve a build from another release; pass an explicit version to install one anyway.`,
    };
  });
}

async function installResolvedManagedPluginSource(
  params: Omit<ManagedPluginSourceInstallParams, "request"> & {
    request: Exclude<ManagedPluginSourceInstallRequest, { source: "official" }>;
  },
  assertOwned: () => void,
  prepareSettlement: () => void | Promise<void>,
): Promise<ManagedPluginSourceInstallResult> {
  const { request } = params;
  const env = params.env ?? process.env;
  const extensionsDir = resolveDefaultPluginExtensionsDir(env);
  if (request.source === "bundled") {
    const result = await installBundledPluginSource({
      ...params,
      rawSpec: request.rawSpec,
      bundledSource: request.bundledSource,
      warning: request.warning,
    });
    return {
      ok: true,
      ...result,
    };
  }

  const consentExemptSource =
    request.source === "local" &&
    request.bundledOrigin === true &&
    !params.requireCapabilityConsent;
  const source =
    request.source === "local"
      ? request.recordSource
      : request.source === "npm-pack"
        ? "npm"
        : request.source;
  const finalAuroArtifactReview =
    params.requireCapabilityConsent &&
    (params.onBeforePluginArtifactCommit || params.beforePersistentEffect)
      ? async (artifact: PluginInstallArtifactConsentRequest) => {
          await params.beforePersistentEffect?.();
          await params.onBeforePluginArtifactCommit?.(artifact, params.snapshot.config);
        }
      : undefined;
  const capabilityConsent = consentExemptSource
    ? undefined
    : await prepareManagedPluginArtifactConsentHandler({
        config: params.snapshot.config,
        env,
        source,
        ...(request.source === "marketplace"
          ? { spec: `${request.plugin}@${request.marketplace}` }
          : "spec" in request
            ? { spec: request.spec }
            : {}),
        ...("expectedIntegrity" in request && request.expectedIntegrity
          ? { expectedIntegrity: request.expectedIntegrity }
          : {}),
        acknowledgeCapabilities: params.acknowledgeCapabilities,
        onCapabilityConsent: params.onCapabilityConsent,
        requireCapabilityConsent: params.requireCapabilityConsent,
        ...(finalAuroArtifactReview ? { beforePersistentEffect: finalAuroArtifactReview } : {}),
      });

  const common = requestDeferredPluginInstall(
    {
      ...params.safetyOverrides,
      ...(request.source === "local" && request.policySource
        ? {
            installPolicyRequest: { kind: "plugin-archive" as const, source: request.policySource },
          }
        : {}),
      config: params.snapshot.config,
      extensionsDir,
      logger: params.logger,
      beforePersistentApply: params.beforePersistentApply,
      onPluginArtifactAccept: capabilityConsent?.onPluginArtifactAccept,
      ...(capabilityConsent || params.onBeforePluginArtifactCommit || params.beforePersistentEffect
        ? {
            onBeforePluginArtifactCommit: async (artifact: PluginInstallArtifactConsentRequest) => {
              await capabilityConsent?.onBeforePluginArtifactCommit(artifact);
              if (!finalAuroArtifactReview) {
                await params.onBeforePluginArtifactCommit?.(artifact, params.snapshot.config);
                await params.beforePersistentEffect?.();
              }
            },
          }
        : {}),
    },
    undefined,
    assertOwned,
    prepareSettlement,
  );
  const complete = async <T extends SourceInstallerResult>(
    installResult: Promise<T>,
    completed: {
      install: (result: Extract<T, { ok: true }>) => PluginInstallRecord;
      expectedPluginId?: string;
      snapshot?: ConfigSnapshotForInstallPersist;
      successMessage?: string;
    },
  ): Promise<ManagedPluginSourceInstallResult> => {
    const result = await installResult;
    if (!result.ok) {
      return result;
    }
    // SAFETY: The ok check excludes every failure arm; preserve T's source-specific success fields.
    const installed = result as Extract<T, { ok: true }> & {
      pluginId: string;
      targetDir: string;
    };
    if (request.source === "local" && request.link) {
      await capabilityConsent?.onBeforePluginArtifactCommit({
        pluginId: installed.pluginId,
        stagedArtifactDir: request.path,
        mode: request.mode ?? "install",
      });
    }
    const transaction = takePluginInstallTransaction(installed);
    if (completed.expectedPluginId && installed.pluginId !== completed.expectedPluginId) {
      await transaction?.rollback();
      return {
        ok: false as const,
        error: `official catalog plugin id mismatch: expected ${completed.expectedPluginId}, got ${installed.pluginId}`,
      };
    }
    const warnings: string[] = [];
    const config = await persistPluginInstall({
      persistenceLogger: { warn: (message) => warnings.push(message) },
      ...params,
      snapshot: completed.snapshot ?? params.snapshot,
      pluginId: installed.pluginId,
      install: capabilityConsent
        ? capabilityConsent.applyAcceptedSurface(installed.pluginId, completed.install(installed))
        : completed.install(installed),
      transaction,
      successMessage: completed.successMessage,
      beforePersistentApply: params.beforePersistentApply,
    });
    return {
      ...installed,
      config,
      ...(warnings.length > 0 ? { warnings: [...new Set(warnings)] } : {}),
    };
  };

  if (request.source === "local") {
    const installPath = request.link ? request.path : undefined;
    const linkedSnapshot = request.link
      ? {
          ...params.snapshot,
          config: {
            ...params.snapshot.config,
            plugins: {
              ...params.snapshot.config.plugins,
              load: {
                ...params.snapshot.config.plugins?.load,
                paths: uniqueStrings([
                  ...(params.snapshot.config.plugins?.load?.paths ?? []),
                  request.path,
                ]),
              },
            },
          },
        }
      : params.snapshot;
    return await complete(
      installPluginFromPath({
        ...common,
        path: request.path,
        mode: request.mode,
        ...(request.link ? { dryRun: true, allowSourceTypeScriptEntries: true } : {}),
      }),
      {
        snapshot: linkedSnapshot,
        successMessage: request.successMessage,
        install: (result) => ({
          source: request.recordSource,
          sourcePath: request.recordPath ?? request.path,
          installPath: installPath ?? result.targetDir,
          version: result.version,
          ...(request.expectedIntegrity ? { integrity: request.expectedIntegrity } : {}),
        }),
      },
    );
  }

  if (request.source === "marketplace") {
    return await complete(
      installPluginFromMarketplace({
        ...common,
        marketplace: request.marketplace,
        plugin: request.plugin,
        mode: request.mode,
      }),
      {
        install: (result) => ({
          source: "marketplace",
          installPath: result.targetDir,
          version: result.version,
          marketplaceName: result.marketplaceName,
          marketplaceSource: result.marketplaceSource,
          marketplacePlugin: result.marketplacePlugin,
        }),
      },
    );
  }

  if (request.source === "npm-pack") {
    return await complete(
      installPluginFromNpmPackArchive({
        ...common,
        archivePath: request.archivePath,
        mode: request.mode,
      }),
      {
        install: (result) => ({
          source: "npm",
          spec: result.npmResolution?.resolvedSpec ?? result.manifestName ?? result.pluginId,
          sourcePath: request.archivePath,
          installPath: result.targetDir,
          ...(result.version ? { version: result.version } : {}),
          ...buildNpmResolutionFields(result.npmResolution),
          artifactKind: "npm-pack",
          artifactFormat: "tgz",
          ...(result.npmResolution?.integrity
            ? { npmIntegrity: result.npmResolution.integrity }
            : {}),
          ...(result.npmResolution?.shasum ? { npmShasum: result.npmResolution.shasum } : {}),
          ...(result.npmTarballName ? { npmTarballName: result.npmTarballName } : {}),
        }),
      },
    );
  }

  if (request.source === "git") {
    return await complete(
      installPluginFromGitSpec({ ...common, spec: request.spec, mode: request.mode }),
      {
        install: (result) => ({
          source: "git",
          spec: request.spec,
          installPath: result.targetDir,
          version: result.version,
          resolvedAt: result.git.resolvedAt,
          gitUrl: result.git.url,
          gitRef: result.git.ref,
          gitCommit: result.git.commit,
        }),
      },
    );
  }

  if (request.source === "aurohub") {
    return await complete(
      installPluginFromAuroHub({
        ...common,
        baseUrl: request.aurohubUrl,
        spec: request.spec,
        mode: request.mode,
        ...(request.expectedPluginId ? { expectedPluginId: request.expectedPluginId } : {}),
        ...(request.expectedIntegrity ? { expectedIntegrity: request.expectedIntegrity } : {}),
        ...(request.confirmInstall ? { confirmInstall: request.confirmInstall } : {}),
        ...(params.requireCapabilityConsent ? { confirmOnUpdate: true } : {}),
        ...(params.requireAuroHubTrust ? { requireAuroHubTrust: true } : {}),
      }),
      {
        expectedPluginId: request.expectedPluginId,
        install: (result) => ({
          ...buildAuroHubPluginInstallRecordFields(result.aurohub),
          spec: request.recordSpec ?? request.spec,
          installPath: result.targetDir,
        }),
      },
    );
  }

  const expectedPluginId = request.expectedPluginId;
  return await complete(
    installPluginFromNpmSpec({
      ...common,
      spec: request.spec,
      mode: request.mode,
      ...(request.trustedSourceLinkedOfficialInstall
        ? { trustedSourceLinkedOfficialInstall: true }
        : {}),
      ...(expectedPluginId ? { expectedPluginId } : {}),
      ...(request.expectedIntegrity ? { expectedIntegrity: request.expectedIntegrity } : {}),
    }),
    {
      expectedPluginId,
      install: (result) => ({
        source: "npm",
        spec: request.pin
          ? (result.npmResolution?.resolvedSpec ?? request.spec)
          : (request.recordSpec ?? request.spec),
        installPath: result.targetDir,
        ...(result.version ? { version: result.version } : {}),
        ...buildNpmResolutionFields(result.npmResolution),
      }),
    },
  );
}
