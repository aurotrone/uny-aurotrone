import type {
  PluginCatalogEntry,
  PluginDiscoveryCategory,
  PluginDiscoveryDetail,
  PluginDiscoveryEntry,
  PluginDiscoveryLocalFacts,
  PluginsInspectResult,
  PluginsListResult,
} from "../../packages/gateway-protocol/src/schema/plugins.js";
import { comparePluginCatalogEntries } from "../../packages/plugin-package-contract/src/catalog-order.js";
import type { AurotroneConfig } from "../config/types.aurotrone.js";
import type {
  AuroHubPluginCatalogEntry,
  AuroHubPluginDetail,
} from "../infra/aurohub-plugin-catalog.js";
import { buildPluginCapabilitySummary } from "./capability-summary.js";
import { emptyInstalledPluginComponents } from "./installed-plugin-components.js";
import { projectPluginOverviewCapabilities } from "./installed-plugin-overview.js";

const DISCOVERY_ID_PREFIX = "ch_";
const LOCAL_DISCOVERY_ID_PREFIX = "local_";
const DISCOVERY_ID_PAYLOAD = /^[A-Za-z0-9_-]+$/u;

function normalizedAlias(value: string | null | undefined): string | undefined {
  const normalized = value?.trim().toLowerCase();
  return normalized || undefined;
}

function indexAuroHubPlugins(
  plugins: readonly PluginCatalogEntry[],
): Map<string, PluginCatalogEntry> {
  const index = new Map<string, PluginCatalogEntry>();
  for (const plugin of plugins) {
    const packageName = localAuroHubIdentity(plugin);
    const identity = normalizedAlias(packageName);
    if (identity) {
      index.set(identity, plugin);
    }
  }
  return index;
}

function projectLocalFacts(
  plugin: PluginCatalogEntry | undefined,
  mutationAllowed: boolean,
  remoteInstallable = true,
): PluginDiscoveryLocalFacts {
  if (!plugin) {
    return {
      present: false,
      installed: false,
      enabled: false,
      state: "not-installed",
      action: mutationAllowed ? "install" : "unavailable",
    };
  }
  return {
    present: true,
    installed: plugin.installed,
    enabled: plugin.enabled,
    state: plugin.state,
    pluginId: plugin.id,
    ...(!plugin.installed && plugin.install ? { install: plugin.install } : {}),
    action: plugin.installed
      ? "manage"
      : mutationAllowed && (remoteInstallable || plugin.install)
        ? "install"
        : "unavailable",
  };
}

function encodeDiscoveryId(prefix: string, identity: string): string {
  const normalized = identity.trim();
  if (!normalized) {
    throw new Error("Cannot encode an empty plugin discovery identity.");
  }
  return `${prefix}${Buffer.from(normalized, "utf8").toString("base64url")}`;
}

export function encodePluginDiscoveryId(packageName: string): string {
  const normalized = packageName.trim();
  if (!normalized) {
    throw new Error("Cannot encode an empty AuroHub package identity.");
  }
  return encodeDiscoveryId(DISCOVERY_ID_PREFIX, normalized);
}

function encodeLocalPluginDiscoveryId(identity: string): string {
  return encodeDiscoveryId(LOCAL_DISCOVERY_ID_PREFIX, identity);
}

export function pluginCatalogId(plugin: Pick<PluginCatalogEntry, "id" | "aurohubPackage">): string {
  return plugin.aurohubPackage
    ? encodePluginDiscoveryId(plugin.aurohubPackage)
    : encodeLocalPluginDiscoveryId(plugin.id);
}

export function resolvePluginDiscoveryIdentity(
  id: string,
): { origin: "aurohub" | "local"; identity: string } | undefined {
  const prefix = id.startsWith(DISCOVERY_ID_PREFIX)
    ? DISCOVERY_ID_PREFIX
    : id.startsWith(LOCAL_DISCOVERY_ID_PREFIX)
      ? LOCAL_DISCOVERY_ID_PREFIX
      : undefined;
  if (!prefix) {
    return undefined;
  }
  const payload = id.slice(prefix.length);
  if (!payload || !DISCOVERY_ID_PAYLOAD.test(payload)) {
    return undefined;
  }
  try {
    const identity = Buffer.from(payload, "base64url").toString("utf8");
    const encoded = encodeDiscoveryId(prefix, identity);
    return encoded === id
      ? { origin: prefix === DISCOVERY_ID_PREFIX ? "aurohub" : "local", identity }
      : undefined;
  } catch {
    return undefined;
  }
}

export function joinAuroHubPluginCatalog(params: {
  remote: readonly AuroHubPluginCatalogEntry[];
  categories?: readonly PluginDiscoveryCategory[];
  local: PluginsListResult;
  includeBundledOnly?: boolean;
  intent?: "all" | "bundled" | "trending" | "official" | "updated" | "featured";
  category?: string;
  query?: string;
  cursor?: string;
}): PluginDiscoveryEntry[] {
  const localIndex = indexAuroHubPlugins(params.local.plugins);
  const remote = params.remote.map((plugin) => {
    const localPlugin = localIndex.get(normalizedAlias(plugin.packageName) ?? "");
    const categories = [
      ...new Set([...plugin.categories, ...(localPlugin?.capabilityCategories ?? [])]),
    ];
    return {
      id: encodePluginDiscoveryId(plugin.packageName),
      catalog: {
        name: plugin.displayName,
        packageName: plugin.packageName,
        ...(plugin.summary ? { summary: plugin.summary } : {}),
        family: plugin.family,
        ...(plugin.ownerHandle ? { author: plugin.ownerHandle } : {}),
        official: plugin.isOfficial,
        categories,
        ...categoryPriorityFacts(plugin.packageName, categories, params.categories),
        ...(plugin.iconUrl ? { imageUrl: plugin.iconUrl } : {}),
        ...(plugin.latestVersion ? { latestVersion: plugin.latestVersion } : {}),
        ...(plugin.downloads !== undefined ? { downloads: plugin.downloads } : {}),
        ...(plugin.installs !== undefined ? { installs: plugin.installs } : {}),
        ...(plugin.verificationTier ? { verificationTier: plugin.verificationTier } : {}),
        ...(plugin.featured !== undefined ? { featured: plugin.featured } : {}),
        ...(plugin.trending !== undefined ? { trending: plugin.trending } : {}),
        ...(plugin.featuredRank !== undefined ? { featuredRank: plugin.featuredRank } : {}),
        ...(plugin.trendingRank !== undefined ? { trendingRank: plugin.trendingRank } : {}),
        publishedToAuroHub: true,
      },
      local: projectLocalFacts(localPlugin, params.local.mutationAllowed),
    };
  });
  if ((!params.includeBundledOnly && params.intent !== "all") || params.cursor) {
    return remote;
  }
  const publishedPackages = new Set(
    params.remote.map((plugin) => normalizedAlias(plugin.packageName)),
  );
  const query = normalizedAlias(params.query)?.normalize("NFC");
  const localOnly = params.local.plugins
    .filter(
      (plugin) =>
        !publishedPackages.has(normalizedAlias(localAuroHubIdentity(plugin))) &&
        ((params.intent === "all" &&
          plugin.installed &&
          (!params.categories ||
            params.query?.trim() ||
            plugin.capabilityCategories?.some(
              (category) => !params.category || category === params.category,
            ))) ||
          (params.includeBundledOnly &&
            plugin.origin === "bundled" &&
            (params.intent !== "bundled" || !localAuroHubIdentity(plugin)))),
    )
    .filter((plugin) => {
      const categories = localDiscoveryCategories(plugin);
      if (params.category && !categories.includes(params.category)) {
        return false;
      }
      if (!query) {
        return true;
      }
      return [plugin.id, plugin.packageName, plugin.name, plugin.description, ...categories]
        .flatMap((value) => (value ? [value.toLowerCase().normalize("NFC")] : []))
        .some((value) => value.includes(query));
    })
    .toSorted((left, right) => left.name.localeCompare(right.name))
    .map((plugin) =>
      projectLocalDiscoveryEntry(
        plugin,
        params.local.mutationAllowed,
        params.includeBundledOnly && plugin.origin === "bundled",
        params.categories,
      ),
    );
  const joined = [...localOnly, ...remote];
  return params.intent === "all" && !query
    ? joined.toSorted((left, right) => comparePluginCatalogEntries(left, right, params.category))
    : joined;
}

function localDiscoveryCategories(plugin: PluginCatalogEntry): string[] {
  return [
    ...new Set([
      ...(plugin.categories ?? (plugin.category ? [plugin.category] : [])),
      ...(plugin.capabilityCategories ?? []),
    ]),
  ];
}

function localAuroHubIdentity(plugin: PluginCatalogEntry): string | undefined {
  return (
    plugin.aurohubPackage ??
    (plugin.install?.source === "aurohub" ? plugin.install.packageName : undefined)
  );
}

function projectLocalDiscoveryEntry(
  plugin: PluginCatalogEntry,
  mutationAllowed: boolean,
  publicationVerified = false,
  categories?: readonly PluginDiscoveryCategory[],
): PluginDiscoveryEntry {
  const aurohubIdentity = localAuroHubIdentity(plugin);
  const publishedToAuroHub = aurohubIdentity ? true : publicationVerified ? false : undefined;
  const packageName = plugin.aurohubPackage ?? plugin.packageName;
  const official = plugin.origin === "bundled";
  return {
    id: aurohubIdentity
      ? encodePluginDiscoveryId(aurohubIdentity)
      : encodeLocalPluginDiscoveryId(plugin.id),
    catalog: {
      name: plugin.name,
      ...(packageName ? { packageName } : {}),
      ...(plugin.description ? { summary: plugin.description } : {}),
      official,
      ...(official ? { author: "aurotrone" } : {}),
      categories: localDiscoveryCategories(plugin),
      ...(official
        ? categoryPriorityFacts(packageName, localDiscoveryCategories(plugin), categories)
        : {}),
      ...(publishedToAuroHub !== undefined ? { publishedToAuroHub } : {}),
      ...(plugin.version ? { latestVersion: plugin.version } : {}),
    },
    local: projectLocalFacts(plugin, mutationAllowed, false),
  };
}

function categoryPriorityFacts(
  packageName: string | undefined,
  memberships: readonly string[],
  categories: readonly PluginDiscoveryCategory[] = [],
): { categoryRanks?: Record<string, number> } {
  const ranks = categories.flatMap((category) => {
    const rank =
      packageName && memberships.includes(category.slug)
        ? (category.pinnedPackages?.indexOf(packageName) ?? -1)
        : -1;
    return rank >= 0 ? [[category.slug, rank] as const] : [];
  });
  return ranks.length ? { categoryRanks: Object.fromEntries(ranks) } : {};
}

export function findLocalPluginByIdentity(
  local: PluginsListResult,
  identity: string,
  origin: "aurohub" | "local" = "aurohub",
): PluginCatalogEntry | undefined {
  return origin === "local"
    ? local.plugins.find((plugin) => plugin.id === identity)
    : indexAuroHubPlugins(local.plugins).get(normalizedAlias(identity) ?? "");
}

export function joinLocalPluginDetail(params: {
  plugin: PluginCatalogEntry;
  local: PluginsListResult;
  inspection?: PluginsInspectResult;
}): { plugin: PluginDiscoveryEntry; detail: PluginDiscoveryDetail } {
  const plugin = projectLocalDiscoveryEntry(params.plugin, params.local.mutationAllowed);
  const inspection = params.inspection;
  const capabilities = inspection?.overview?.capabilities;
  const contracts = { ...capabilities?.contracts };
  if (inspection?.declared.tools.length) {
    contracts.tools = inspection.declared.tools;
  }
  return {
    plugin,
    detail: {
      origin: "local",
      ...(plugin.catalog.official
        ? { author: { handle: "aurotrone", displayName: "Aurotrone", official: true } }
        : inspection?.overview?.publisherName
          ? { author: { displayName: inspection.overview.publisherName } }
          : {}),
      ...(params.plugin.packageName ? { packageName: params.plugin.packageName } : {}),
      topics: [],
      ...(params.plugin.recommendedPrompts !== undefined
        ? { recommendedPrompts: params.plugin.recommendedPrompts }
        : inspection?.overview?.recommendedPrompts !== undefined
          ? { recommendedPrompts: inspection.overview.recommendedPrompts }
          : {}),
      ...(inspection?.overview?.readme ? { readme: inspection.overview.readme } : {}),
      ...(inspection?.overview?.repositoryUrl
        ? { repositoryUrl: inspection.overview.repositoryUrl }
        : {}),
      ...(inspection?.overview?.documentationUrl
        ? { documentationUrl: inspection.overview.documentationUrl }
        : {}),
      ...(Object.keys(contracts).length ? { contracts } : {}),
      ...(capabilities?.providers.length ? { providers: capabilities.providers } : {}),
      ...(capabilities?.channels.length ? { channels: capabilities.channels } : {}),
      ...(capabilities?.ui !== undefined ? { uiCapabilities: capabilities.ui } : {}),
      configuration: [],
      mcpServers: inspection?.components.mcpServers ?? [],
      skills: (inspection?.components.skills ?? []).map((name) => ({ name })),
      versions: [],
      selectedRelease: null,
      downloadability: {
        status: "unknown",
        reason: "Local metadata does not establish AuroHub release downloadability.",
      },
    },
  };
}

export function joinAuroHubPluginDetail(params: {
  remote: AuroHubPluginDetail;
  local: PluginsListResult;
}): { plugin: PluginDiscoveryEntry; detail: PluginDiscoveryDetail } {
  const [plugin] = joinAuroHubPluginCatalog({ remote: [params.remote], local: params.local });
  if (!plugin) {
    throw new Error("AuroHub returned no plugin detail.");
  }
  const detail: PluginDiscoveryDetail = {
    origin: "aurohub",
    packageName: params.remote.packageName,
    registry: params.remote.registry,
    tags: params.remote.tags,
    selectedRelease: params.remote.selectedRelease,
    downloadability: params.remote.downloadability,
    metadata: params.remote.metadata,
    ...(params.remote.owner ? { author: params.remote.owner } : {}),
    topics: params.remote.topics,
    ...(params.remote.createdAt !== undefined ? { createdAt: params.remote.createdAt } : {}),
    ...(params.remote.updatedAt !== undefined ? { updatedAt: params.remote.updatedAt } : {}),
    ...(params.remote.readme ? { readme: params.remote.readme } : {}),
    ...(params.remote.repositoryUrl ? { repositoryUrl: params.remote.repositoryUrl } : {}),
    ...(params.remote.documentationUrl ? { documentationUrl: params.remote.documentationUrl } : {}),
    ...(params.remote.compatibility ? { compatibility: params.remote.compatibility } : {}),
    ...(params.remote.contracts ? { contracts: params.remote.contracts } : {}),
    ...(params.remote.providers ? { providers: params.remote.providers } : {}),
    ...(params.remote.channels ? { channels: params.remote.channels } : {}),
    ...(params.remote.uiCapabilities !== undefined
      ? { uiCapabilities: params.remote.uiCapabilities }
      : {}),
    ...(params.remote.recommendedPrompts !== undefined
      ? { recommendedPrompts: params.remote.recommendedPrompts }
      : {}),
    configuration: params.remote.configFields,
    mcpServers: params.remote.mcpServers,
    ...(params.remote.mcpServerDetails ? { mcpServerDetails: params.remote.mcpServerDetails } : {}),
    skills: params.remote.skills,
    versions: params.remote.versions,
    ...(params.remote.verification ? { verification: params.remote.verification } : {}),
    ...(params.remote.security ? { security: params.remote.security } : {}),
  };
  return { plugin, detail };
}

export function projectAuroHubPluginInspection(params: {
  remote: AuroHubPluginDetail;
  local: PluginsListResult;
  config: AurotroneConfig;
}): PluginsInspectResult {
  const { remote, local, config } = params;
  const localPlugin = findLocalPluginByIdentity(local, remote.packageName);
  const installedPlugin = localPlugin?.installed ? localPlugin : undefined;
  const runtimePlugin = remote.runtimeId
    ? findLocalPluginByIdentity(
        { ...local, plugins: local.plugins.filter((plugin) => plugin.id === remote.runtimeId) },
        remote.packageName,
      )
    : undefined;
  const summary = buildPluginCapabilitySummary({
    manifest: {
      contracts: remote.contracts,
      channels: remote.channels,
      providers: remote.providers,
      mcpServers: Object.fromEntries(remote.mcpServers.map((name) => [name, {}])),
      skills: remote.skills.map((skill) => skill.name),
    },
    origin: "global",
    entryConfig: runtimePlugin?.installed ? config.plugins?.entries?.[runtimePlugin.id] : undefined,
    conversationAccessAccepted: "if-declared",
  });
  const catalog = joinAuroHubPluginDetail({ remote, local });
  return {
    ok: true,
    plugin: {
      id: installedPlugin?.id ?? catalog.plugin.id,
      name: remote.displayName,
      ...(remote.selectedRelease ? { version: remote.selectedRelease.version } : {}),
      ...(remote.summary ? { description: remote.summary } : {}),
      origin: "aurohub",
      installed: Boolean(installedPlugin),
      enabled: installedPlugin?.enabled ?? false,
    },
    source: {
      kind: "aurohub",
      packageName: remote.packageName,
    },
    ...summary,
    declaredSurfaceStatus: remote.metadata.manifest === "available" ? "partial" : "unavailable",
    components: emptyInstalledPluginComponents(),
    overview: {
      ...(remote.recommendedPrompts !== undefined
        ? { recommendedPrompts: remote.recommendedPrompts }
        : {}),
      ...(remote.metadata.manifest === "available"
        ? {
            capabilities: projectPluginOverviewCapabilities(
              summary.declared,
              remote.uiCapabilities,
            ),
          }
        : {}),
      ...(remote.readme ? { readme: remote.readme } : {}),
      ...(remote.repositoryUrl ? { repositoryUrl: remote.repositoryUrl } : {}),
      ...(remote.documentationUrl ? { documentationUrl: remote.documentationUrl } : {}),
      ...(remote.owner?.displayName ? { publisherName: remote.owner.displayName } : {}),
    },
    ...(remote.trust ? { trust: remote.trust } : {}),
    catalog,
  };
}
