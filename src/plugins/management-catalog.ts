import { asSafeIntegerInRange } from "@aurotrone/normalization-core/number-coercion";
import { normalizeOptionalString } from "@aurotrone/normalization-core/string-coerce";
import type { PluginCatalogEntry } from "../../packages/gateway-protocol/src/schema/plugins.js";
import { MANIFEST_KEY } from "../compat/legacy-names.js";
import type { AurotroneConfig } from "../config/types.aurotrone.js";
import type { PluginInstallRecord } from "../config/types.plugins.js";
import { resolveAuroHubBaseUrl } from "../infra/aurohub-client.js";
import {
  fetchAuroHubPluginDetail,
  fetchAuroHubPluginVersionCategories,
} from "../infra/aurohub-plugin-catalog.js";
import { parseAuroHubPluginSpec } from "../infra/aurohub-spec.js";
import { parseRegistryNpmSpec } from "../infra/npm-registry-spec.js";
import { normalizeCatalogIconUrl } from "./catalog-icon-registry.js";
import { getProcessGatewayPluginMetadataSnapshot } from "./current-plugin-metadata-state.js";
import { shouldRejectHardlinkedPluginFiles } from "./hardlink-policy.js";
import { createInstalledPluginOwnershipResolver } from "./installed-plugin-package-ownership.js";
import type { PluginManifestRecord } from "./manifest-registry.js";
import type { PluginDiagnostic } from "./manifest-types.js";
import {
  resolveTrustedOfficialAuroHubPackageName,
  resolveTrustedSourceLinkedOfficialAuroHubInstall,
  resolveTrustedSourceLinkedOfficialNpmInstall,
} from "./official-external-install-records.js";
import {
  getOfficialExternalPluginCatalogManifest,
  listOfficialExternalPluginCatalogEntries,
  loadConfiguredHostedOfficialExternalPluginCatalogEntries,
  resolveOfficialExternalPluginId,
  resolveOfficialExternalPluginInstall,
  resolveOfficialExternalPluginInstallSources,
  type OfficialExternalPluginCatalogEntry,
} from "./official-external-plugin-catalog.js";
import type { OfficialCatalogResult } from "./official-external-plugin-catalog.types.js";
import {
  getPluginCache,
  getPluginMetadataSnapshotCache,
  getProcessPluginCache,
  getScopedPluginCache,
  withPluginCache,
} from "./plugin-cache.js";
import type { PluginMetadataSnapshot } from "./plugin-metadata-snapshot.js";
import { resolveManifestProviderAuthChoices } from "./provider-auth-choices.js";
import { listRecommendedToolInstalls } from "./recommended-tool-installs.js";

export function resolveManagedSetupCatalogIconUrl(params: {
  config: AurotroneConfig;
  iconUrl: string;
}): string | undefined {
  const requested = normalizeCatalogIconUrl(normalizeOptionalString(params.iconUrl) ?? "");
  if (!requested) {
    return undefined;
  }
  const allowedUrls = [
    ...resolveManifestProviderAuthChoices({
      config: params.config,
      includeUntrustedWorkspacePlugins: false,
      includeWorkspacePlugins: false,
    }).map((choice) => choice.icon),
    ...listRecommendedToolInstalls().map((install) => install.icon),
  ];
  return allowedUrls.some(
    (iconUrl) => normalizeCatalogIconUrl(normalizeOptionalString(iconUrl) ?? "") === requested,
  )
    ? requested
    : undefined;
}

export type ManagedPluginCatalogEntry = PluginCatalogEntry;

export type ManagedPluginIconSource = {
  kind: "file";
  path: string;
  rootPath: string;
  rejectHardlinks: boolean;
};
export type ManagedPluginAuroHubIconSource = {
  kind: "aurohub";
  baseUrl: string;
  packageName: string;
};

export function resolveInstalledPluginAuroHubIconSource(params: {
  installRecord?: PluginInstallRecord;
  aurohubPackage?: string;
}): ManagedPluginAuroHubIconSource | undefined {
  const record = params.installRecord;
  const recordedPackage =
    record?.source === "aurohub" && normalizeOptionalString(record.aurohubPackage);
  const recordedUrl = record?.source === "aurohub" && normalizeOptionalString(record.aurohubUrl);
  if (recordedPackage && recordedUrl) {
    return {
      kind: "aurohub",
      baseUrl: resolveAuroHubBaseUrl(recordedUrl),
      packageName: recordedPackage,
    };
  }
  return params.aurohubPackage
    ? { kind: "aurohub", baseUrl: "https://aurohub.ai", packageName: params.aurohubPackage }
    : undefined;
}

export function resolvePluginIconSource(params: {
  metadata: PluginMetadataSnapshot;
  pluginId: string;
}): ManagedPluginIconSource | undefined {
  const normalizedPluginId = params.metadata.normalizePluginId(params.pluginId);
  const manifest = params.metadata.byPluginId.get(normalizedPluginId);
  const localIconPath = normalizeOptionalString(manifest?.iconPath);
  if (localIconPath && manifest) {
    return {
      kind: "file",
      path: localIconPath,
      rootPath: manifest.rootDir,
      rejectHardlinks: shouldRejectHardlinkedPluginFiles({
        origin: manifest.origin,
        rootDir: manifest.rootDir,
      }),
    };
  }
  return undefined;
}

export async function resolvePluginIconSources(params: {
  metadata: PluginMetadataSnapshot;
  pluginId: string;
  env: NodeJS.ProcessEnv;
}): Promise<Array<ManagedPluginIconSource | ManagedPluginAuroHubIconSource>> {
  const { metadata, env } = params;
  const pluginId = metadata.normalizePluginId(params.pluginId);
  const file = resolvePluginIconSource({ metadata, pluginId });
  const sources: Array<ManagedPluginIconSource | ManagedPluginAuroHubIconSource> = file
    ? [file]
    : [];
  const record = metadata.index.plugins.find(
    (candidate) => metadata.normalizePluginId(candidate.pluginId) === pluginId,
  );
  if (!record) {
    return sources;
  }
  const ownership = createInstalledPluginOwnershipResolver(metadata.index, env).resolvePackage(
    record.pluginId,
  );
  const installOwner = ownership.ok ? ownership.value.installOwner : undefined;
  const installRecord = installOwner ? metadata.index.installRecords[installOwner] : undefined;
  const officialCatalog = await loadOfficialCatalog();
  const { aurohubPackage } = resolveInstalledHostedOfficialEntry({
    record,
    installOwner,
    installRecord,
    officialEntries: prepareCatalogEntries(officialCatalog.entries),
    bundledOfficialEntries: prepareCatalogEntries(listOfficialExternalPluginCatalogEntries()),
  });
  const remote = resolveInstalledPluginAuroHubIconSource({ installRecord, aurohubPackage });
  if (remote) {
    sources.push(remote);
  }
  return sources;
}

export function resolvePluginActivityIconSource(params: {
  metadata: PluginMetadataSnapshot;
  pluginId: string;
  toolName?: string;
}): ManagedPluginIconSource | undefined {
  const pluginId = params.metadata.normalizePluginId(params.pluginId);
  const manifest = params.metadata.byPluginId.get(pluginId);
  if (!manifest) {
    return undefined;
  }
  const overrides = manifest.toolActivityIconPaths;
  const override =
    params.toolName && overrides && Object.hasOwn(overrides, params.toolName)
      ? overrides[params.toolName]
      : undefined;
  const iconPath = override ?? manifest.activityIconPath;
  return iconPath
    ? {
        kind: "file",
        path: iconPath,
        rootPath: manifest.rootDir,
        rejectHardlinks: shouldRejectHardlinkedPluginFiles({
          origin: manifest.origin,
          rootDir: manifest.rootDir,
        }),
      }
    : undefined;
}
function getManagedPluginCache(metadata?: PluginMetadataSnapshot) {
  if (metadata) {
    return getPluginMetadataSnapshotCache(metadata);
  }
  const scoped = getScopedPluginCache();
  if (scoped?.kind === "operation") {
    return scoped;
  }
  const candidate = getProcessPluginCache().desiredMetadata;
  if (candidate && candidate.boot === getProcessGatewayPluginMetadataSnapshot()) {
    return candidate.cache;
  }
  return getPluginCache();
}

export function withManagedPluginCache<
  TParams extends { config: AurotroneConfig; metadata?: PluginMetadataSnapshot },
  TResult,
>(run: (params: TParams) => Promise<TResult>): (params: TParams) => Promise<TResult> {
  return (params) => withPluginCache(getManagedPluginCache(params.metadata), () => run(params));
}

export function clearManagedPluginCatalogCache(): void {
  const cache = getManagedPluginCache();
  cache.officialCatalog = undefined;
  cache.pluginVersionCategories = undefined;
  cache.pluginPublisherHandles = undefined;
}

function mergeCatalogMetadata(
  hosted: OfficialExternalPluginCatalogEntry,
  bundled: OfficialExternalPluginCatalogEntry,
  options: { hostedFeaturedAuthoritative: boolean },
): OfficialExternalPluginCatalogEntry {
  const hostedManifest = getOfficialExternalPluginCatalogManifest(hosted);
  const bundledManifest = getOfficialExternalPluginCatalogManifest(bundled);
  const bundledCatalog = bundledManifest?.catalog;
  const bundledPlugin = bundledManifest?.plugin;
  const bundledName = normalizeOptionalString(bundled.name);
  const bundledDescription = normalizeOptionalString(bundled.description);
  const bundledKind = normalizeOptionalString(bundled.kind);
  const bundledSource = normalizeOptionalString(bundled.source);
  const hostedFeatured = typeof hosted.featured === "boolean" ? hosted.featured : false;
  const mergedCatalog =
    bundledCatalog ||
    hostedManifest?.catalog ||
    (options.hostedFeaturedAuthoritative && hostedFeatured)
      ? {
          ...hostedManifest?.catalog,
          ...bundledCatalog,
          ...(options.hostedFeaturedAuthoritative ? { featured: hostedFeatured } : {}),
        }
      : undefined;
  if (!mergedCatalog && !bundledPlugin) {
    return hosted;
  }
  return {
    ...hosted,
    ...(!normalizeOptionalString(hosted.name) && bundledName ? { name: bundledName } : {}),
    ...(!normalizeOptionalString(hosted.description) && bundledDescription
      ? { description: bundledDescription }
      : {}),
    ...(!normalizeOptionalString(hosted.kind) && bundledKind ? { kind: bundledKind } : {}),
    ...(!normalizeOptionalString(hosted.source) && bundledSource ? { source: bundledSource } : {}),
    [MANIFEST_KEY]: {
      ...hostedManifest,
      ...(bundledPlugin ? { plugin: { ...hostedManifest?.plugin, ...bundledPlugin } } : {}),
      ...(mergedCatalog ? { catalog: mergedCatalog } : {}),
    },
  };
}

export function prepareCatalogEntry(entry: OfficialExternalPluginCatalogEntry) {
  const install = resolveOfficialExternalPluginInstall(entry);
  const sources = resolveOfficialExternalPluginInstallSources(entry, { resolvedInstall: install });
  const aurohubSpec = sources.find((source) => source.source === "aurohub")?.spec;
  const npmSpec = sources.find((source) => source.source === "npm")?.spec;
  return {
    entry,
    install,
    selectedSource: sources[0],
    aurohub: aurohubSpec ? parseAuroHubPluginSpec(aurohubSpec) : undefined,
    npmPackage: npmSpec ? parseRegistryNpmSpec(npmSpec)?.name : undefined,
  };
}

type PreparedCatalogEntry = ReturnType<typeof prepareCatalogEntry>;

export function prepareCatalogEntries(entries: readonly OfficialExternalPluginCatalogEntry[]) {
  let prepared: PreparedCatalogEntry[] | undefined;
  return () => (prepared ??= entries.map(prepareCatalogEntry));
}

function overlayBundledOfficialPluginCatalogMetadata(
  entries: readonly OfficialExternalPluginCatalogEntry[],
  options: { hostedFeaturedAuthoritative: boolean },
): OfficialExternalPluginCatalogEntry[] {
  const bundledFacts =
    entries.length > 0 ? listOfficialExternalPluginCatalogEntries().map(prepareCatalogEntry) : [];
  return entries.map((entry) => {
    const { aurohub, npmPackage } = prepareCatalogEntry(entry);
    const matches = bundledFacts.filter(
      (bundled) =>
        (aurohub && bundled.aurohub?.name === aurohub.name) ||
        (npmPackage && bundled.npmPackage === npmPackage),
    );
    const bundled = matches.length === 1 ? matches[0]?.entry : undefined;
    if (bundled) {
      return mergeCatalogMetadata(entry, bundled, options);
    }
    if (!options.hostedFeaturedAuthoritative) {
      return entry;
    }
    const hostedManifest = getOfficialExternalPluginCatalogManifest(entry);
    if (entry.featured !== true && !hostedManifest?.catalog) {
      return entry;
    }
    return {
      ...entry,
      [MANIFEST_KEY]: {
        ...hostedManifest,
        catalog: {
          ...hostedManifest?.catalog,
          featured: entry.featured === true,
        },
      },
    };
  });
}

export async function loadOfficialCatalog(cachedOnly = false): Promise<OfficialCatalogResult> {
  const cache = getManagedPluginCache();
  let fact = cache.officialCatalog;
  if (!fact) {
    const prepared: NonNullable<typeof cache.officialCatalog> = {
      value: {
        entries: overlayBundledOfficialPluginCatalogMetadata(
          listOfficialExternalPluginCatalogEntries(),
          { hostedFeaturedAuthoritative: false },
        ),
        error: "catalog refresh pending; refresh the plugin list to see completed enrichment",
      },
    };
    prepared.pending = loadConfiguredHostedOfficialExternalPluginCatalogEntries().then((result) => {
      const hostedFeaturedAuthoritative =
        result.source === "hosted" || result.source === "hosted-snapshot";
      prepared.value = {
        entries: overlayBundledOfficialPluginCatalogMetadata(result.entries, {
          hostedFeaturedAuthoritative,
        }),
        hostedFeaturedAuthoritative,
        ...("error" in result ? { error: result.error } : {}),
      };
      prepared.pending = undefined;
      return prepared.value;
    });
    fact = prepared;
    cache.officialCatalog = fact;
    void prepared.pending.catch(() => {
      if (cache.officialCatalog === fact) {
        cache.officialCatalog = undefined;
      }
    });
  }
  return cachedOnly ? fact.value : (fact.pending ?? fact.value);
}

export function pluginVersionKey(name: string, version: string): string {
  return JSON.stringify([name, version]);
}

export async function loadInstalledPluginPublisherHandle(
  source: ManagedPluginAuroHubIconSource,
  cachedOnly = false,
): Promise<string | undefined> {
  const cache = (getManagedPluginCache().pluginPublisherHandles ??= new Map());
  const key = JSON.stringify([source.baseUrl, source.packageName]);
  let fact = cache.get(key);
  if (!fact) {
    const pending = fetchAuroHubPluginDetail({
      baseUrl: source.baseUrl,
      packageName: source.packageName,
      skipAuth: true,
    })
      .then(
        (detail) => ({
          value: normalizeOptionalString(detail.owner?.handle ?? detail.ownerHandle)?.toLowerCase(),
        }),
        () => ({ value: undefined }),
      )
      .then((ready) => {
        cache.set(key, ready);
        return ready;
      });
    fact = { pending };
    cache.set(key, fact);
  }
  return "value" in fact ? fact.value : cachedOnly ? undefined : (await fact.pending).value;
}

export async function loadInstalledPluginCategories(params: {
  baseUrl: string;
  packages: Array<{ name: string; version: string }>;
  cachedOnly?: boolean;
}): Promise<Map<string, string[] | null> | null | undefined> {
  const cache = (getManagedPluginCache().pluginVersionCategories ??= new Map());
  const packages = params.packages.toSorted(
    (left, right) =>
      left.name.localeCompare(right.name) || left.version.localeCompare(right.version),
  );
  const key = JSON.stringify([params.baseUrl, packages]);
  let fact = cache.get(key);
  if (!fact) {
    const pending = fetchAuroHubPluginVersionCategories({
      baseUrl: params.baseUrl,
      skipAuth: true,
      packages,
    })
      .then(
        (results) =>
          new Map(
            results.map((result) => [
              pluginVersionKey(result.name, result.version),
              result.categories,
            ]),
          ),
        () => null,
      )
      .then((value) => {
        const ready = { value };
        cache.set(key, ready);
        return ready;
      });
    fact = { pending };
    cache.set(key, fact);
  }
  return "value" in fact ? fact.value : params.cachedOnly ? undefined : (await fact.pending).value;
}

export function normalizeKinds(kind: string | readonly string[] | undefined): string[] | undefined {
  const values = (typeof kind === "string" ? [kind] : (kind ?? []))
    .map((value) => value.trim())
    .filter(Boolean);
  return values.length > 0 ? [...new Set(values)] : undefined;
}

export function normalizeFeaturedAt(value: unknown): number | undefined {
  return asSafeIntegerInRange(value, { min: 0 });
}

export function projectPluginCatalogCategoryFacts(
  manifest: PluginManifestRecord | undefined,
  enabled: boolean,
): Pick<PluginCatalogEntry, "categories" | "category" | "capabilityCategories"> {
  const category = deriveLegacyPluginCategory(manifest);
  const categories = manifest?.categories;
  const mediaGeneration =
    enabled &&
    Boolean(
      manifest?.contracts?.imageGenerationProviders?.length ||
      manifest?.contracts?.videoGenerationProviders?.length ||
      manifest?.contracts?.musicGenerationProviders?.length,
    );
  return {
    ...(categories?.length ? { categories: [...categories] } : {}),
    ...(category ? { category } : {}),
    ...(mediaGeneration ? { capabilityCategories: ["media"] } : {}),
  };
}

function deriveLegacyPluginCategory(
  manifest: PluginManifestRecord | undefined,
): string | undefined {
  if (!manifest) {
    return undefined;
  }
  if (manifest.channels.length > 0 || Object.keys(manifest.channelConfigs ?? {}).length > 0) {
    return "channel";
  }
  const mediaProvider =
    Object.keys(manifest.imageGenerationProviderMetadata ?? {}).length > 0 ||
    Object.keys(manifest.videoGenerationProviderMetadata ?? {}).length > 0 ||
    Object.keys(manifest.musicGenerationProviderMetadata ?? {}).length > 0 ||
    Object.keys(manifest.mediaUnderstandingProviderMetadata ?? {}).length > 0;
  if (
    manifest.providers.length > 0 ||
    manifest.providerEndpoints?.length ||
    manifest.modelCatalog ||
    mediaProvider
  ) {
    return "provider";
  }
  const kinds = normalizeKinds(manifest.kind);
  if (kinds?.includes("memory")) {
    return "memory";
  }
  if (kinds?.includes("context-engine")) {
    return "context-engine";
  }
  if (
    manifest.contracts?.tools?.length ||
    Object.keys(manifest.toolMetadata ?? {}).length > 0 ||
    manifest.skills.length > 0
  ) {
    return "tool";
  }
  return undefined;
}

export function firstPluginError(
  diagnostics: readonly PluginDiagnostic[],
  pluginId: string,
): string | undefined {
  return diagnostics.find(
    (diagnostic) => diagnostic.level === "error" && diagnostic.pluginId === pluginId,
  )?.message;
}

export function compareCatalogEntries(
  left: ManagedPluginCatalogEntry,
  right: ManagedPluginCatalogEntry,
): number {
  const featured = Number(Boolean(right.featured)) - Number(Boolean(left.featured));
  if (featured !== 0) {
    return featured;
  }
  if (left.featured && right.featured && left.featuredAt !== right.featuredAt) {
    if (left.featuredAt === undefined) {
      return 1;
    }
    if (right.featuredAt === undefined) {
      return -1;
    }
    return right.featuredAt - left.featuredAt;
  }
  const order = (left.order ?? Number.MAX_SAFE_INTEGER) - (right.order ?? Number.MAX_SAFE_INTEGER);
  return order !== 0 ? order : left.name.localeCompare(right.name);
}

function resolveInstalledOfficialCatalogEntry(params: {
  entries: ReturnType<typeof prepareCatalogEntries>;
  packageName?: string;
  source: "aurohub" | "npm";
}): PreparedCatalogEntry | undefined {
  if (!params.packageName) {
    return undefined;
  }
  const matches = params
    .entries()
    .filter(
      ({ aurohub, npmPackage }) =>
        (params.source === "aurohub" ? aurohub?.name : npmPackage) === params.packageName,
    );
  return matches.length === 1 ? matches[0] : undefined;
}

type PluginIndexRecord = PluginMetadataSnapshot["index"]["plugins"][number];

export function resolveInstalledPluginPresentation(params: {
  record: PluginIndexRecord;
  manifest?: PluginManifestRecord;
  officialEntry?: OfficialExternalPluginCatalogEntry;
  hostedListingAuthoritative: boolean;
}): Pick<ManagedPluginCatalogEntry, "name" | "description" | "version"> {
  const { record, manifest, officialEntry, hostedListingAuthoritative } = params;
  const manifestName = manifest?.name !== record.packageName ? manifest?.name : undefined;
  const localName = manifestName ?? manifest?.channelCatalogMeta?.label ?? record.pluginId;
  const localDescription =
    manifest?.description ?? manifest?.channelCatalogMeta?.blurb ?? manifest?.packageDescription;
  const name =
    (hostedListingAuthoritative ? normalizeOptionalString(officialEntry?.title) : undefined) ??
    localName;
  const description =
    (hostedListingAuthoritative
      ? normalizeOptionalString(officialEntry?.description)
      : undefined) ?? localDescription;
  const version = record.packageVersion ?? manifest?.version;
  return {
    name,
    ...(description ? { description } : {}),
    ...(version ? { version } : {}),
  };
}

export function resolveInstalledHostedOfficialEntry(params: {
  record: PluginIndexRecord;
  installOwner?: string;
  installRecord?: PluginInstallRecord;
  officialEntries: ReturnType<typeof prepareCatalogEntries>;
  bundledOfficialEntries: ReturnType<typeof prepareCatalogEntries>;
}): {
  entry?: OfficialExternalPluginCatalogEntry;
  aurohubPackage?: string;
} {
  const identityPluginId = params.installOwner ?? params.record.pluginId;
  const trustedOfficialAuroHubSpec = params.installRecord
    ? resolveTrustedSourceLinkedOfficialAuroHubInstall({
        pluginId: identityPluginId,
        record: params.installRecord,
      })?.aurohubSpec
    : undefined;
  const trustedOfficialNpmSpec = params.installRecord
    ? resolveTrustedSourceLinkedOfficialNpmInstall({
        pluginId: identityPluginId,
        record: params.installRecord,
      })?.npmSpec
    : undefined;
  const sourceLinkedOfficialAuroHubPackage = trustedOfficialAuroHubSpec
    ? parseAuroHubPluginSpec(trustedOfficialAuroHubSpec)?.name
    : undefined;
  const currentOfficialAuroHubPackage = params.installRecord
    ? resolveTrustedOfficialAuroHubPackageName(params.installRecord)
    : undefined;
  const trustedOfficialNpmPackage = trustedOfficialNpmSpec
    ? parseRegistryNpmSpec(trustedOfficialNpmSpec)?.name
    : undefined;
  const bundledPublishedEntry =
    params.record.origin === "bundled"
      ? resolveInstalledOfficialCatalogEntry({
          entries: params.bundledOfficialEntries,
          packageName: params.record.packageName,
          source: "npm",
        })
      : undefined;
  const installedOfficialIdentity = sourceLinkedOfficialAuroHubPackage
    ? { source: "aurohub" as const, packageName: sourceLinkedOfficialAuroHubPackage }
    : trustedOfficialNpmPackage
      ? { source: "npm" as const, packageName: trustedOfficialNpmPackage }
      : currentOfficialAuroHubPackage &&
          (!params.record.packageName ||
            params.record.packageName === currentOfficialAuroHubPackage)
        ? { source: "aurohub" as const, packageName: currentOfficialAuroHubPackage }
        : bundledPublishedEntry && params.record.packageName
          ? { source: "npm" as const, packageName: params.record.packageName }
          : undefined;
  const hasInstalledOfficialProvenance = Boolean(
    installedOfficialIdentity &&
    (!params.record.packageName ||
      params.record.packageName === installedOfficialIdentity.packageName),
  );
  const bundledOfficialEntry =
    bundledPublishedEntry ??
    resolveInstalledOfficialCatalogEntry({
      entries: params.bundledOfficialEntries,
      packageName: hasInstalledOfficialProvenance
        ? installedOfficialIdentity?.packageName
        : undefined,
      source: installedOfficialIdentity?.source ?? "aurohub",
    });
  const hostedPackageName =
    installedOfficialIdentity?.source === "npm"
      ? bundledOfficialEntry?.aurohub?.name
      : installedOfficialIdentity?.packageName;
  return {
    entry: resolveInstalledOfficialCatalogEntry({
      entries: params.officialEntries,
      packageName: hasInstalledOfficialProvenance ? hostedPackageName : undefined,
      source: "aurohub",
    })?.entry,
    aurohubPackage: hasInstalledOfficialProvenance ? hostedPackageName : undefined,
  };
}

export function resolveOfficialEntryById(
  entries: readonly OfficialExternalPluginCatalogEntry[],
  pluginId: string,
): OfficialExternalPluginCatalogEntry | undefined {
  return entries.find((entry) => resolveOfficialExternalPluginId(entry) === pluginId);
}
