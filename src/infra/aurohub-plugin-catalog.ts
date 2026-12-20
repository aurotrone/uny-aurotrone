import { isRecord } from "@aurotrone/normalization-core/record-coerce";
import { truncateUtf16Safe } from "@aurotrone/normalization-core/utf16-slice";
import type { SchemaContract } from "../../packages/gateway-protocol/src/schema-contract.js";
import type {
  AuroHubDownloadability,
  AuroHubSelectedRelease,
} from "../../packages/gateway-protocol/src/schema/aurohub-listing.js";
import type {
  PluginDiscoveryDetail,
  PluginDiscoveryCategory,
  PluginInstallTrust,
} from "../../packages/gateway-protocol/src/schema/plugins.js";
import { validatePluginCategories } from "../../packages/plugin-package-contract/src/index.js";
import { normalizeCatalogIconUrl } from "../plugins/catalog-icon-registry.js";
import { isCanonicalAuroHubPackageName } from "../templates/schema-portability.js";
import {
  fetchAuroHubJson,
  isAuroHubTelemetryDisabled,
  isDefaultAuroHubBaseUrl,
  readAuroHubNonEmptyStringFields,
  readAuroHubStringArrayField,
  readAuroHubStringField,
  readRequiredAuroHubBooleanField as readRequiredBoolean,
  readRequiredAuroHubNumberField,
  readRequiredAuroHubStringField,
  resolveAuroHubImageUrl,
  resolveAuroHubBaseUrl,
  type AuroHubRequestParams,
} from "./aurohub-client.js";
import {
  parseAuroHubPluginCapabilities,
  parseAuroHubPluginMcpServer,
  parseAuroHubPluginCompatibility,
  type AuroHubPluginCompatibility,
  type AuroHubPluginCapabilities,
} from "./aurohub-plugin-manifest.js";
import {
  readAuroHubPluginReleaseFacts,
  type AuroHubPluginSecurity,
} from "./aurohub-plugin-release.js";

type AuroHubAppConnection = {
  app: { slug: string; name: string; iconUrl?: string };
  connectors: { id: string; name: string; packageName: string; appId: string }[];
};

type AuroHubConnectionEvidence = {
  connections?: AuroHubAppConnection[];
  connectionsIncomplete?: boolean;
};

export type AuroHubPluginCatalogEntry = {
  packageName: string;
  displayName: string;
  family: "code-plugin" | "bundle-plugin";
  summary?: string;
  ownerHandle?: string;
  isOfficial: boolean;
  categories: string[];
  latestVersion?: string;
  runtimeId?: string;
  iconUrl?: string;
  downloads?: number;
  installs?: number;
  verificationTier?: string;
  featured?: boolean;
  trending?: boolean;
  featuredRank?: number;
  trendingRank?: number;
};

export type AuroHubPluginDetail = AuroHubPluginCatalogEntry &
  AuroHubPluginCapabilities & {
    owner?: NonNullable<SchemaContract<PluginDiscoveryDetail["author"]>>;
    topics: string[];
    createdAt?: number;
    updatedAt?: number;
    readme?: string;
    repositoryUrl?: string;
    documentationUrl?: string;
    compatibility?: AuroHubPluginCompatibility;
    configFields: SchemaContract<PluginDiscoveryDetail["configuration"]>;
    mcpServers: string[];
    mcpServerDetails?: PluginDiscoveryDetail["mcpServerDetails"];
    skills: SchemaContract<PluginDiscoveryDetail["skills"]>;
    versions: AuroHubPluginVersion[];
    registry: string;
    tags: Record<string, string>;
    selectedRelease: AuroHubSelectedRelease | null;
    downloadability: AuroHubDownloadability;
    metadata: NonNullable<SchemaContract<PluginDiscoveryDetail["metadata"]>>;
    trust?: PluginInstallTrust;
    verification?: AuroHubPluginVerification;
    security?: AuroHubPluginSecurity;
  };

type AuroHubPluginVersion = PluginDiscoveryDetail["versions"][number];

type AuroHubPluginVerification = NonNullable<SchemaContract<PluginDiscoveryDetail["verification"]>>;

export type AuroHubPluginCategory = SchemaContract<PluginDiscoveryCategory>;

export type AuroHubPluginVersionCategories = {
  name: string;
  version: string;
  categories: string[] | null;
};

type AuroHubReadOptions = Pick<
  AuroHubRequestParams,
  "baseUrl" | "token" | "skipAuth" | "timeoutMs" | "signal"
>;

const BARE_ICON_KEY = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/u;
const PLUGIN_CATEGORY_ICON_KEYS = new Set([
  "activity",
  "book-open",
  "brain",
  "bot",
  "database",
  "git-branch",
  "globe",
  "message-circle",
  "message-square",
  "mic",
  "monitor",
  "package",
  "palette",
  "shield",
  "wrench",
  "plug",
  "code-xml",
  "server",
  "files",
  "inbox",
  "list-todo",
  "calendar-days",
  "wallet-cards",
  "megaphone",
  "chart-no-axes-combined",
  "workflow",
  "search",
]);

function readOptionalNonNegativeNumber(
  value: Record<string, unknown>,
  field: string,
  context: string,
  kind: "number" | "integer" = "number",
): number | undefined {
  const candidate = value[field];
  if (candidate === undefined || candidate === null) {
    return undefined;
  }
  if (typeof candidate !== "number" || !Number.isFinite(candidate) || candidate < 0) {
    throw new Error(`Malformed AuroHub ${context}: expected ${field} to be non-negative.`);
  }
  if (kind === "integer" && !Number.isInteger(candidate)) {
    throw new Error(`Malformed AuroHub ${context}: expected ${field} to be an integer.`);
  }
  return candidate;
}

function readOptionalBoolean(
  value: Record<string, unknown>,
  field: string,
  context: string,
): boolean | undefined {
  return value[field] == null ? undefined : readRequiredBoolean(value, field, context);
}

function parseCatalogPackage(
  value: unknown,
  context: string,
  baseUrl?: string,
): AuroHubPluginCatalogEntry {
  if (!isRecord(value)) {
    throw new Error(`Malformed AuroHub ${context}: expected package to be an object.`);
  }
  const family = readRequiredAuroHubStringField(value, "family", context);
  if (family !== "code-plugin" && family !== "bundle-plugin") {
    throw new Error(`Malformed AuroHub ${context}: unsupported package family ${family}.`);
  }
  const stats = readOptionalRecord(value, "stats", context);
  const display = readAuroHubNonEmptyStringFields(
    value,
    ["summary", "ownerHandle", "latestVersion", "runtimeId"],
    context,
  );
  const icon =
    readAuroHubStringField(value, "icon", context) ??
    readAuroHubStringField(value, "ownerImage", context);
  const iconUrl = resolveAuroHubImageUrl(icon, baseUrl) ?? icon;
  const verificationTier = readAuroHubStringField(value, "verificationTier", context);
  const featured = readOptionalBoolean(value, "featured", context);
  const trending = readOptionalBoolean(value, "trending", context);
  const featuredRank = readOptionalNonNegativeNumber(value, "featuredRank", context, "integer");
  const trendingRank = readOptionalNonNegativeNumber(value, "trendingRank", context, "integer");
  const downloads = stats
    ? readOptionalNonNegativeNumber(stats, "downloads", `${context} stats`)
    : undefined;
  const installs = stats
    ? readOptionalNonNegativeNumber(stats, "installs", `${context} stats`)
    : undefined;
  return {
    packageName: readRequiredAuroHubStringField(value, "name", context),
    displayName: readRequiredAuroHubStringField(value, "displayName", context),
    family,
    isOfficial: readOptionalBoolean(value, "isOfficial", context) === true,
    categories: readAuroHubStringArrayField(value, "categories", context) ?? [],
    ...display,
    ...(iconUrl ? { iconUrl } : {}),
    ...(verificationTier ? { verificationTier } : {}),
    ...(featured !== undefined ? { featured } : {}),
    ...(trending !== undefined ? { trending } : {}),
    ...(featuredRank !== undefined ? { featuredRank } : {}),
    ...(trendingRank !== undefined ? { trendingRank } : {}),
    ...(downloads !== undefined ? { downloads } : {}),
    ...(installs !== undefined ? { installs } : {}),
  };
}

function parsePluginCategories(value: unknown): AuroHubPluginCategory[] {
  if (!isRecord(value) || !Array.isArray(value.categories)) {
    throw new Error(
      "Malformed AuroHub plugin categories response: expected categories to be an array.",
    );
  }
  const seenSlugs = new Set<string>();
  const seenOrders = new Set<number>();
  const categories = value.categories.map((entry, index): AuroHubPluginCategory => {
    if (!isRecord(entry)) {
      throw new Error(`Malformed AuroHub plugin category ${index}: expected an object.`);
    }
    const slug = readRequiredAuroHubStringField(entry, "slug", `plugin category ${index}`);
    const icon = readRequiredAuroHubStringField(entry, "icon", `plugin category ${index}`);
    const order = readRequiredAuroHubNumberField(entry, "order", `plugin category ${index}`);
    if (!BARE_ICON_KEY.test(icon)) {
      throw new Error(`Malformed AuroHub plugin category ${slug}: invalid icon key.`);
    }
    if (!Number.isInteger(order) || order < 0 || seenSlugs.has(slug) || seenOrders.has(order)) {
      throw new Error(`Malformed AuroHub plugin category ${slug}: duplicate or invalid ordering.`);
    }
    const pinnedPackages = readAuroHubStringArrayField(
      entry,
      "pinnedPackages",
      `plugin category ${slug}`,
    );
    if (
      pinnedPackages &&
      (new Set(pinnedPackages).size !== pinnedPackages.length ||
        pinnedPackages.some((name) => !name.trim() || name !== name.trim()))
    ) {
      throw new Error(
        `Malformed AuroHub plugin category ${slug}: duplicate or invalid pinned package.`,
      );
    }
    seenSlugs.add(slug);
    seenOrders.add(order);
    return {
      slug,
      label: readRequiredAuroHubStringField(entry, "label", `plugin category ${slug}`),
      description: readRequiredAuroHubStringField(entry, "description", `plugin category ${slug}`),
      icon: PLUGIN_CATEGORY_ICON_KEYS.has(icon) ? icon : "package",
      order,
      ...(pinnedPackages ? { pinnedPackages } : {}),
      ...readAuroHubNonEmptyStringFields(entry, ["previewCursor"], `plugin category ${slug}`),
    };
  });
  return categories.toSorted((left, right) => left.order - right.order);
}

function readOptionalRecord(
  source: Record<string, unknown>,
  field: string,
  context: string,
): Record<string, unknown> | undefined {
  const value = source[field];
  if (value === undefined || value === null) {
    return undefined;
  }
  if (!isRecord(value)) {
    throw new Error(`Malformed AuroHub ${context}: expected ${field} to be an object.`);
  }
  return value;
}

function parseManifest(
  value: Record<string, unknown> | undefined,
): Pick<
  AuroHubPluginDetail,
  | "compatibility"
  | "configFields"
  | "mcpServers"
  | "mcpServerDetails"
  | "skills"
  | keyof AuroHubPluginCapabilities
> {
  if (!value) {
    return { configFields: [], mcpServers: [], skills: [] };
  }
  const { configFields, mcpServers, bundledSkills } = value;
  if (!Array.isArray(configFields) || !Array.isArray(mcpServers) || !Array.isArray(bundledSkills)) {
    throw new Error("Malformed AuroHub plugin manifest summary: expected capability arrays.");
  }
  const compatibility = parseAuroHubPluginCompatibility(
    readOptionalRecord(value, "compatibility", "plugin manifest summary"),
    "plugin manifest compatibility",
  );
  const mcpServerDetails = mcpServers.map(parseAuroHubPluginMcpServer);
  return {
    ...(compatibility ? { compatibility } : {}),
    ...parseAuroHubPluginCapabilities(value),
    configFields: configFields.map((entry, index) => {
      if (!isRecord(entry)) {
        throw new Error(`Malformed AuroHub plugin config field ${index}: expected an object.`);
      }
      const description = readAuroHubStringField(
        entry,
        "description",
        `plugin config field ${index}`,
      );
      return Object.assign(
        {
          name: readRequiredAuroHubStringField(entry, "name", `plugin config field ${index}`),
          required: readRequiredBoolean(entry, "required", `plugin config field ${index}`),
          sensitive: readRequiredBoolean(entry, "sensitive", `plugin config field ${index}`),
        },
        description ? { description } : {},
      );
    }),
    mcpServers: mcpServerDetails.map(({ name }) => name),
    ...(mcpServerDetails.length ? { mcpServerDetails } : {}),
    skills: bundledSkills.map((entry, index) => {
      if (!isRecord(entry)) {
        throw new Error(`Malformed AuroHub bundled skill ${index}: expected an object.`);
      }
      const description = readAuroHubStringField(entry, "description", `bundled skill ${index}`);
      return Object.assign(
        { name: readRequiredAuroHubStringField(entry, "name", `bundled skill ${index}`) },
        description ? { description } : {},
      );
    }),
  };
}

function parseVerification(
  value: Record<string, unknown> | undefined,
): AuroHubPluginVerification | undefined {
  if (!value) {
    return undefined;
  }
  const display = readAuroHubNonEmptyStringFields(
    value,
    ["summary", "sourceRepo", "sourceCommit", "sourcePath", "scanStatus"],
    "plugin verification",
  );
  return {
    tier: readRequiredAuroHubStringField(value, "tier", "plugin verification"),
    ...display,
  };
}

function parseVersions(value: unknown): AuroHubPluginVersion[] {
  if (!isRecord(value) || !Array.isArray(value.items)) {
    throw new Error("Malformed AuroHub plugin versions response: expected items to be an array.");
  }
  return value.items.map((entry, index) => {
    if (!isRecord(entry)) {
      throw new Error(`Malformed AuroHub plugin version ${index}: expected an object.`);
    }
    const changelog = readAuroHubStringField(entry, "changelog", `plugin version ${index}`);
    return {
      version: readRequiredAuroHubStringField(entry, "version", `plugin version ${index}`),
      createdAt: readRequiredAuroHubNumberField(entry, "createdAt", `plugin version ${index}`),
      changelog: changelog ?? "",
      tags: readAuroHubStringArrayField(entry, "distTags", `plugin version ${index}`) ?? [],
    };
  });
}

function readConnectionId(value: unknown, max: number): string | undefined {
  return typeof value === "string" &&
    value.length > 0 &&
    value.length <= max &&
    value === value.trim()
    ? value
    : undefined;
}

function readConnectionDisplayName(value: unknown): string | undefined {
  if (typeof value !== "string" || value.length > 512) {
    return undefined;
  }
  return truncateUtf16Safe(value.trim().replace(/\s+/gu, " "), 120) || undefined;
}

function readAppConnections(response: Record<string, unknown>): AuroHubConnectionEvidence {
  const evidence: AuroHubConnectionEvidence =
    typeof response.connectionsIncomplete === "boolean"
      ? { connectionsIncomplete: response.connectionsIncomplete }
      : {};
  const value = response.connections;
  if (!Array.isArray(value) || value.length > 1) {
    return evidence;
  }
  if (value.length === 0) {
    return { ...evidence, connections: [] };
  }
  const [entry] = value;
  if (!isRecord(entry) || !isRecord(entry.app) || !Array.isArray(entry.connectors)) {
    return evidence;
  }
  const slug = readConnectionId(entry.app.slug, 160);
  const name = readConnectionDisplayName(entry.app.name);
  if (!slug || !name) {
    return evidence;
  }
  const iconUrl =
    typeof entry.app.iconUrl === "string" ? normalizeCatalogIconUrl(entry.app.iconUrl) : undefined;
  const connectors: AuroHubAppConnection["connectors"] = [];
  const candidates = entry.connectors.slice(0, 5);
  if (candidates.length < entry.connectors.length) {
    evidence.connectionsIncomplete = true;
  }
  for (const item of candidates) {
    if (!isRecord(item)) {
      continue;
    }
    const id = readConnectionId(item.id, 128);
    const connectorName = readConnectionDisplayName(item.name);
    const appId = readConnectionId(item.appId, 256);
    const packageName = readConnectionId(item.packageName, 214);
    if (
      id &&
      connectorName &&
      appId &&
      packageName &&
      isCanonicalAuroHubPackageName(packageName) &&
      !connectors.some((other) => other.packageName === packageName)
    ) {
      connectors.push({ id, name: connectorName, packageName, appId });
    }
  }
  if (connectors.length || !entry.connectors.length) {
    evidence.connections = [{ app: { slug, name, ...(iconUrl ? { iconUrl } : {}) }, connectors }];
  }
  return evidence;
}

export async function fetchAuroHubPluginCatalog(
  params: AuroHubReadOptions & {
    query?: string;
    searchSource?: "aurotrone-control-ui";
    intent?: "all" | "trending" | "official" | "featured";
    officialOnly?: boolean;
    category?: string;
    cursor?: string;
    limit?: number;
  },
): Promise<
  AuroHubConnectionEvidence & {
    items: AuroHubPluginCatalogEntry[];
    categories?: AuroHubPluginCategory[];
    nextCursor?: string;
  }
> {
  const query = params.query?.trim();
  const shared = {
    baseUrl: params.baseUrl,
    token: params.token,
    skipAuth: params.skipAuth,
    timeoutMs: params.timeoutMs,
    signal: params.signal,
  };
  if (query) {
    const searchSource = isAuroHubTelemetryDisabled() ? undefined : params.searchSource;
    const value = await fetchAuroHubJson<unknown>({
      ...shared,
      path: "/api/v1/plugins/search",
      retryTransientReads: searchSource === undefined,
      search: {
        q: query,
        searchSource,
        category: params.category,
        isOfficial: params.officialOnly || params.intent === "official" ? "true" : undefined,
        limit: params.limit ? String(params.limit) : undefined,
      },
    });
    const baseUrl = params.baseUrl;
    if (!isRecord(value) || !Array.isArray(value.results)) {
      throw new Error("Malformed AuroHub plugin search response: expected results to be an array.");
    }
    return {
      ...readAppConnections(value),
      items: value.results.map((result, index) => {
        if (!isRecord(result)) {
          throw new Error(`Malformed AuroHub plugin search result ${index}: expected an object.`);
        }
        return parseCatalogPackage(result.package, `plugin search result ${index}`, baseUrl);
      }),
    };
  }
  const curatedCategory = (params.intent ?? "all") === "all" && Boolean(params.category);
  const value = await fetchAuroHubJson<unknown>({
    ...shared,
    skipAuth:
      params.skipAuth ??
      (curatedCategory && !params.token && isDefaultAuroHubBaseUrl(params.baseUrl)),
    path: "/api/v1/plugins",
    search: {
      category: params.category,
      cursor: params.cursor,
      featured: params.intent === "featured" ? "true" : undefined,
      isOfficial: params.officialOnly || params.intent === "official" ? "true" : undefined,
      curated: curatedCategory ? "true" : undefined,
      sort:
        params.intent === "featured"
          ? undefined
          : params.intent === "trending"
            ? "trending"
            : "downloads",
      limit: params.limit ? String(params.limit) : undefined,
    },
  });
  const baseUrl = params.baseUrl;
  if (!isRecord(value) || !Array.isArray(value.items)) {
    throw new Error("Malformed AuroHub plugin catalog response: expected items to be an array.");
  }
  const nextCursor = readAuroHubStringField(value, "nextCursor", "plugin catalog response");
  return {
    items: value.items.map((item, index) =>
      parseCatalogPackage(item, `plugin catalog item ${index}`, baseUrl),
    ),
    ...(nextCursor ? { nextCursor } : {}),
    ...(value.categories !== undefined ? { categories: parsePluginCategories(value) } : {}),
  };
}

export async function fetchAuroHubPluginOverview(
  options: AuroHubReadOptions = {},
): Promise<{ items: AuroHubPluginCatalogEntry[]; categories: AuroHubPluginCategory[] }> {
  const value = await fetchAuroHubJson<unknown>({
    ...options,
    skipAuth: options.skipAuth ?? (!options.token && isDefaultAuroHubBaseUrl(options.baseUrl)),
    path: "/api/v1/plugins/overview",
    search: { previewCursors: "true" },
  });
  if (!isRecord(value) || !Array.isArray(value.items)) {
    throw new Error("Malformed AuroHub plugin overview response: expected items to be an array.");
  }
  return {
    items: value.items.map((item, index) =>
      parseCatalogPackage(item, `plugin overview item ${index}`, options.baseUrl),
    ),
    categories: parsePluginCategories(value),
  };
}

export async function fetchAuroHubPluginCategories(
  options: AuroHubReadOptions = {},
): Promise<AuroHubPluginCategory[]> {
  const value = await fetchAuroHubJson<unknown>({
    ...options,
    skipAuth: options.skipAuth ?? (!options.token && isDefaultAuroHubBaseUrl(options.baseUrl)),
    path: "/api/v1/plugins/categories",
  });
  return parsePluginCategories(value);
}

export async function fetchAuroHubPluginVersionCategories(
  params: AuroHubReadOptions & {
    packages: ReadonlyArray<{ name: string; version: string }>;
  },
): Promise<AuroHubPluginVersionCategories[]> {
  if (params.packages.length === 0) {
    return [];
  }
  if (params.packages.length > 200) {
    throw new Error("AuroHub plugin category batch cannot exceed 200 packages.");
  }
  const value = await fetchAuroHubJson<unknown>({
    ...params,
    method: "POST",
    path: "/api/v1/packages/categories:batch",
    json: { packages: params.packages },
  });
  if (!isRecord(value) || !Array.isArray(value.packages)) {
    throw new Error(
      "Malformed AuroHub plugin category batch response: expected packages to be an array.",
    );
  }
  return value.packages.map((entry, index) => {
    if (!isRecord(entry)) {
      throw new Error(`Malformed AuroHub plugin category batch item ${index}: expected an object.`);
    }
    const rawCategories = entry.categories;
    let categories: string[] | null;
    if (rawCategories === null) {
      categories = null;
    } else {
      const validation = validatePluginCategories(rawCategories);
      if (!validation.ok || !validation.categories) {
        throw new Error(
          `Malformed AuroHub plugin category batch item ${index}: expected categories to be a string array or null.`,
        );
      }
      categories = validation.categories;
    }
    return {
      name: readRequiredAuroHubStringField(entry, "name", `plugin category batch item ${index}`),
      version: readRequiredAuroHubStringField(
        entry,
        "version",
        `plugin category batch item ${index}`,
      ),
      categories,
    };
  });
}

export async function fetchAuroHubPluginDetail(
  params: AuroHubReadOptions & { packageName: string; version?: string },
): Promise<AuroHubPluginDetail> {
  const value = await fetchAuroHubJson<unknown>({
    ...params,
    path: `/api/v1/packages/${encodeURIComponent(params.packageName)}/detail`,
    search: { version: params.version },
  });
  if (!isRecord(value)) {
    throw new Error("Malformed AuroHub plugin detail response: expected an object.");
  }
  if (!isRecord(value.package)) {
    throw new Error("Malformed AuroHub plugin detail response: expected package to be an object.");
  }
  const catalog = parseCatalogPackage(value.package, "plugin detail", params.baseUrl);
  if (catalog.packageName !== params.packageName.trim().toLowerCase()) {
    throw new Error("AuroHub returned a different plugin package identity.");
  }
  const tagsRecord = readOptionalRecord(value.package, "tags", "plugin detail") ?? {};
  const tags = Object.fromEntries(
    Object.keys(tagsRecord).map((tag) => [
      tag,
      readRequiredAuroHubStringField(tagsRecord, tag, "plugin tags"),
    ]),
  );
  const topics = readAuroHubStringArrayField(value.package, "topics", "plugin detail") ?? [];
  const createdAt = readOptionalNonNegativeNumber(value.package, "createdAt", "plugin detail");
  const updatedAt = readOptionalNonNegativeNumber(value.package, "updatedAt", "plugin detail");
  const packageCompatibility = parseAuroHubPluginCompatibility(
    readOptionalRecord(value.package, "compatibility", "plugin detail"),
    "plugin compatibility",
  );
  const ownerRecord = readOptionalRecord(value, "owner", "plugin detail response");
  const ownerFields = readAuroHubNonEmptyStringFields(
    ownerRecord ?? {},
    ["handle", "displayName"],
    "plugin owner",
  );
  const ownerHandle = ownerFields.handle;
  const ownerImageUrl = ownerRecord
    ? readAuroHubStringField(ownerRecord, "image", "plugin owner")
    : undefined;

  const versionRecord = readOptionalRecord(value, "version", "plugin detail response");
  const { selectedRelease, readme, security, trust, downloadability } =
    await readAuroHubPluginReleaseFacts({
      value,
      versionRecord,
      packageName: catalog.packageName,
      version: params.version,
    });
  const manifestRecord = versionRecord
    ? readOptionalRecord(versionRecord, "pluginManifestSummary", "plugin version")
    : undefined;
  const manifest = parseManifest(manifestRecord);
  const verification = parseVerification(
    versionRecord ? readOptionalRecord(versionRecord, "verification", "plugin version") : undefined,
  );
  const owner = {
    ...ownerFields,
    ...(ownerImageUrl ? { imageUrl: ownerImageUrl } : {}),
    ...(typeof ownerRecord?.official === "boolean" ? { official: ownerRecord.official } : {}),
  };
  return {
    ...catalog,
    registry: resolveAuroHubBaseUrl(params.baseUrl),
    tags,
    selectedRelease,
    downloadability,
    metadata: {
      manifest: manifestRecord ? "available" : "missing",
      readme: readme != null ? "available" : "missing",
      security: security ? "available" : "missing",
    },
    ...(trust ? { trust } : {}),
    ...(ownerHandle && !catalog.ownerHandle ? { ownerHandle } : {}),
    ...(Object.keys(owner).length > 0 ? { owner } : {}),
    topics,
    ...(createdAt !== undefined ? { createdAt } : {}),
    ...(updatedAt !== undefined ? { updatedAt } : {}),
    ...(readme ? { readme } : {}),
    ...(verification?.sourceRepo ? { repositoryUrl: verification.sourceRepo } : {}),
    ...(packageCompatibility ? { compatibility: packageCompatibility } : {}),
    ...manifest,
    versions: parseVersions(value.versions),
    ...(verification ? { verification } : {}),
    ...(security ? { security } : {}),
  };
}
