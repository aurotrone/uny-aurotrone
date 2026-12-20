import { isRecord as isJsonObject } from "@aurotrone/normalization-core/record-coerce";
import { normalizeOptionalString } from "@aurotrone/normalization-core/string-coerce";
import type { ExternalPluginCompatibility } from "../../packages/plugin-package-contract/src/index.js";
import {
  AuroHubRequestError,
  fetchAuroHubJson,
  readAuroHubStringField,
  readRequiredAuroHubBooleanField,
  readRequiredAuroHubStringArrayField,
  readRequiredAuroHubStringField,
  type AuroHubFetchOptions,
} from "./aurohub-client.js";
import { reportAuroHubInstallTelemetry } from "./aurohub-telemetry.js";

export type AuroHubPackageFamily = "skill" | "code-plugin" | "bundle-plugin" | "template";
export type AuroHubPackageChannel = "official" | "community" | "private";
export type AuroHubPackageCompatibility = ExternalPluginCompatibility;
type AuroHubPackageHostTarget = {
  os?: string | null;
  arch?: string | null;
  libc?: string | null;
  key?: string | null;
};
type AuroHubPackageEnvironmentSummary = {
  requiresLocalDesktop?: boolean;
  requiresBrowser?: boolean;
  requiresAudioDevice?: boolean;
  requiresNetwork?: boolean;
  requiresExternalServices?: string[];
  requiresOsPermissions?: string[];
  supportsRemoteHost?: boolean;
  knownUnsupported?: string[];
};
export type AuroHubPackageArtifactSummary = {
  kind?: string | null;
  sha256?: string | null;
  size?: number | null;
  format?: string | null;
  npmIntegrity?: string | null;
  npmShasum?: string | null;
  npmTarballName?: string | null;
  npmUnpackedSize?: number | null;
  npmFileCount?: number | null;
  downloadUrl?: string | null;
  tarballUrl?: string | null;
  legacyDownloadUrl?: string | null;
};
type AuroHubArtifactScanState =
  | "pending"
  | "clean"
  | "suspicious"
  | "malicious"
  | "not-run"
  | (string & {});
type AuroHubArtifactModerationState = "approved" | "quarantined" | "revoked" | (string & {});
export type AuroHubPackageSecurityTrust = {
  scanStatus?: AuroHubArtifactScanState | null;
  moderationState?: AuroHubArtifactModerationState | null;
  blockedFromDownload: boolean;
  reasons: string[];
  pending: boolean;
  stale: boolean;
};
export type AuroHubResolvedArtifact =
  | {
      kind: "npm-pack";
      sha256?: string | null;
      size?: number | null;
      format?: "tgz" | (string & {});
      downloadUrl?: string | null;
      npmIntegrity: string;
      npmShasum?: string | null;
    }
  | {
      source: "aurohub";
      artifactKind: "legacy-zip";
      packageName: string;
      version: string;
      downloadUrl?: string | null;
      artifactSha256?: string | null;
      scanState?: AuroHubArtifactScanState | null;
      moderationState?: AuroHubArtifactModerationState | null;
    }
  | {
      source: "aurohub";
      artifactKind: "npm-pack";
      packageName: string;
      version: string;
      downloadUrl?: string | null;
      npmIntegrity: string;
      npmShasum?: string | null;
      artifactSha256?: string | null;
      scanState?: AuroHubArtifactScanState | null;
      moderationState?: AuroHubArtifactModerationState | null;
    };
export type AuroHubPackageArtifactResolverResponse = {
  package?: {
    name?: string | null;
    displayName?: string | null;
    family?: AuroHubPackageFamily | (string & {}) | null;
  } | null;
  version?:
    | ({
        version?: string | null;
        createdAt?: number | null;
        changelog?: string | null;
        distTags?: string[];
        files?: unknown[];
        sha256hash?: string | null;
        compatibility?: AuroHubPackageCompatibility | null;
        artifact?: AuroHubPackageArtifactSummary | null;
        auropack?: AuroHubPackageAuroPackSummary | null;
      } & Record<string, unknown>)
    | string
    | null;
  artifact?: AuroHubResolvedArtifact | null;
};
export type AuroHubPackageSecurityResponse = {
  package?: {
    name?: string | null;
    displayName?: string | null;
    family?: AuroHubPackageFamily | (string & {}) | null;
  } | null;
  release?: {
    id?: string | null;
    version?: string | null;
    artifactKind?: string | null;
    artifactSha256?: string | null;
    npmIntegrity?: string | null;
    npmShasum?: string | null;
  } | null;
  overview: string;
  verdict?: string;
  securityAuditUrl: string;
  trust: AuroHubPackageSecurityTrust;
};
export type AuroHubPackageAuroPackSummary = {
  available: boolean;
  specVersion?: number | null;
  format?: string | null;
  sha256?: string | null;
  size?: number | null;
  fileCount?: number | null;
  manifestSha256?: string | null;
  npmIntegrity?: string | null;
  npmShasum?: string | null;
  npmTarballName?: string | null;
  builtAt?: number | null;
  buildVersion?: string | null;
  hostTargets?: AuroHubPackageHostTarget[];
  environment?: AuroHubPackageEnvironmentSummary | null;
  runtimeBundles?: unknown[];
};
type AuroHubTemplateManifestSummary = {
  schemaVersion: 1;
  agent: { id: string; name?: string; description?: string };
  workspace: { bootstrapFiles: string[]; fileCount: number };
  packages: { skillCount: number; pluginCount: number };
  profiles?: { count: number; hasAurotrone: boolean };
  extensions?: { count: number };
  mcpServerCount: number;
  cronJobCount: number;
};
export type AuroHubPackageListItem = {
  name: string;
  displayName: string;
  family: AuroHubPackageFamily;
  runtimeId?: string | null;
  channel: AuroHubPackageChannel;
  isOfficial: boolean;
  summary?: string | null;
  icon?: string | null;
  ownerHandle?: string | null;
  ownerOfficial?: boolean;
  categories?: string[] | null;
  createdAt: number;
  updatedAt: number;
  latestVersion?: string | null;
  featuredAt?: number;
  capabilityTags?: string[];
  executesCode?: boolean;
  verificationTier?: string | null;
  stats?: {
    downloads?: number;
    installs?: number;
    stars?: number;
    versions?: number;
  } | null;
  auropackAvailable?: boolean;
  hostTargetKeys?: string[];
  environmentFlags?: string[];
  artifact?: AuroHubPackageArtifactSummary | null;
  auropack?: AuroHubPackageAuroPackSummary;
};
export type AuroHubPackageListResponse = {
  items: AuroHubPackageListItem[];
  nextCursor: string | null;
};
export type AuroHubPackageDetail = {
  package:
    | (AuroHubPackageListItem & {
        tags?: Record<string, string>;
        compatibility?: AuroHubPackageCompatibility | null;
        capabilities?: {
          executesCode?: boolean;
          runtimeId?: string;
          capabilityTags?: string[];
          bundleFormat?: string;
          hostTargets?: string[];
          pluginKind?: string;
          channels?: string[];
          providers?: string[];
          hooks?: string[];
          bundledSkills?: string[];
        } | null;
        verification?: {
          tier?: string;
          scope?: string;
          summary?: string;
          sourceRepo?: string;
          sourceCommit?: string;
          hasProvenance?: boolean;
          scanStatus?: string;
        } | null;
        scanStatus?: string | null;
        templateManifestSummary?: AuroHubTemplateManifestSummary | null;
      })
    | null;
  owner?: {
    handle?: string | null;
    displayName?: string | null;
    image?: string | null;
    official?: boolean;
  } | null;
};

export type AuroHubPackageVersion = {
  package: {
    name: string;
    displayName: string;
    family: AuroHubPackageFamily;
  } | null;
  version: {
    version: string;
    createdAt: number;
    changelog: string;
    icon?: string | null;
    distTags?: string[];
    files?: Array<{
      path: string;
      size?: number;
      sha256: string;
      contentType?: string;
    }>;
    sha256hash?: string | null;
    compatibility?: AuroHubPackageCompatibility | null;
    capabilities?: NonNullable<AuroHubPackageDetail["package"]>["capabilities"];
    verification?: NonNullable<AuroHubPackageDetail["package"]>["verification"];
    artifact?: AuroHubPackageArtifactSummary | null;
    auropack?: AuroHubPackageAuroPackSummary;
    templateManifestSummary?: AuroHubTemplateManifestSummary | null;
  } | null;
};

export type AuroHubPackageSearchResult = {
  score: number;
  package: AuroHubPackageListItem;
};

function parseOptionalSecurityPackage(value: unknown): AuroHubPackageSecurityResponse["package"] {
  if (value === undefined || value === null) {
    return value;
  }
  if (!isJsonObject(value)) {
    throw new Error(
      "Malformed AuroHub security response: expected package to be an object or null.",
    );
  }
  const result: NonNullable<AuroHubPackageSecurityResponse["package"]> = {};
  for (const field of ["name", "displayName", "family"] as const) {
    const parsed = readAuroHubStringField(value, field, "security package");
    if (parsed !== undefined) {
      result[field] = parsed;
    }
  }
  return result;
}

function parseOptionalSecurityRelease(value: unknown): AuroHubPackageSecurityResponse["release"] {
  if (value === undefined || value === null) {
    return value;
  }
  if (!isJsonObject(value)) {
    throw new Error(
      "Malformed AuroHub security response: expected release to be an object or null.",
    );
  }
  const result: NonNullable<AuroHubPackageSecurityResponse["release"]> = {};
  const releaseId = readAuroHubStringField(value, "releaseId", "security release");
  const legacyId = readAuroHubStringField(value, "id", "security release");
  const version = readAuroHubStringField(value, "version", "security release");
  const id = releaseId ?? legacyId;
  if (id !== undefined) {
    result.id = id;
  }
  if (version !== undefined) {
    result.version = version;
  }
  for (const field of ["artifactKind", "artifactSha256", "npmIntegrity", "npmShasum"] as const) {
    const parsed = readAuroHubStringField(value, field, "security release");
    if (parsed !== undefined) {
      result[field] = parsed;
    }
  }
  return result;
}

export function parseAuroHubPackageSecurityResponse(
  value: unknown,
): AuroHubPackageSecurityResponse {
  if (!isJsonObject(value)) {
    throw new Error("Malformed AuroHub security response: expected an object.");
  }
  const trust = value.trust;
  if (!isJsonObject(trust)) {
    throw new Error("Malformed AuroHub security response: expected trust to be an object.");
  }
  const parsedTrust: AuroHubPackageSecurityTrust = {
    blockedFromDownload: readRequiredAuroHubBooleanField(
      trust,
      "blockedFromDownload",
      "security trust",
    ),
    reasons: readRequiredAuroHubStringArrayField(trust, "reasons", "security trust"),
    pending: readRequiredAuroHubBooleanField(trust, "pending", "security trust"),
    stale: readRequiredAuroHubBooleanField(trust, "stale", "security trust"),
  };
  const scanStatus = readAuroHubStringField(trust, "scanStatus", "security trust");
  const moderationState = readAuroHubStringField(trust, "moderationState", "security trust");
  if (scanStatus !== undefined) {
    parsedTrust.scanStatus = scanStatus;
  }
  if (moderationState !== undefined) {
    parsedTrust.moderationState = moderationState;
  }
  const result: AuroHubPackageSecurityResponse = {
    overview: readRequiredAuroHubStringField(value, "overview", "security response"),
    securityAuditUrl: readRequiredAuroHubStringField(
      value,
      "securityAuditUrl",
      "security response",
    ),
    trust: parsedTrust,
  };
  const parsedPackage = parseOptionalSecurityPackage(value.package);
  const verdict = readAuroHubStringField(value, "verdict", "security response");
  if (verdict) {
    result.verdict = verdict;
  }
  const parsedRelease = parseOptionalSecurityRelease(value.release);
  if (parsedPackage !== undefined) {
    result.package = parsedPackage;
  }
  if (parsedRelease !== undefined) {
    result.release = parsedRelease;
  }
  return result;
}

export async function fetchAuroHubPackageDetail(
  params: AuroHubFetchOptions & {
    name: string;
  },
): Promise<AuroHubPackageDetail> {
  return await fetchAuroHubJson<AuroHubPackageDetail>({
    baseUrl: params.baseUrl,
    path: `/api/v1/packages/${encodeURIComponent(params.name)}`,
    token: params.token,
    timeoutMs: params.timeoutMs,
    signal: params.signal,
  });
}

export type AuroHubTemplatesOverviewOptions = AuroHubFetchOptions & {
  limit?: number;
  includeCategoryEntries?: boolean;
};

export async function fetchAuroHubTemplatesOverview(
  params: AuroHubTemplatesOverviewOptions,
): Promise<unknown> {
  try {
    return await fetchAuroHubJson<unknown>({
      ...params,
      path: "/api/v1/templates/overview",
      search: {
        limit: String(params.limit ?? 8),
        include: params.includeCategoryEntries === true ? "categoryEntries" : undefined,
      },
    });
  } catch (error) {
    if (error instanceof AuroHubRequestError && error.status === 404) {
      return { complete: false };
    }
    throw error;
  }
}

export async function listAuroHubPackages(
  params: AuroHubFetchOptions & {
    family?: AuroHubPackageFamily;
    isOfficial?: boolean;
    category?: string;
    featured?: boolean;
    limit?: number;
    cursor?: string;
  },
): Promise<AuroHubPackageListResponse> {
  const result = await fetchAuroHubJson<AuroHubPackageListResponse>({
    baseUrl: params.baseUrl,
    path: "/api/v1/packages",
    token: params.token,
    timeoutMs: params.timeoutMs,
    signal: params.signal,
    search: {
      family: params.family,
      isOfficial: params.isOfficial === undefined ? undefined : String(params.isOfficial),
      category: params.category,
      featured: params.featured ? "true" : undefined,
      limit: params.limit === undefined ? undefined : String(params.limit),
      cursor: params.cursor,
    },
  });
  if (
    !isJsonObject(result) ||
    !Array.isArray(result.items) ||
    !result.items.every(isJsonObject) ||
    (result.nextCursor !== null && typeof result.nextCursor !== "string")
  ) {
    throw new Error("Malformed AuroHub package list response.");
  }
  return result;
}

export async function fetchAuroHubPackageVersion(
  params: AuroHubFetchOptions & {
    name: string;
    version: string;
  },
): Promise<AuroHubPackageVersion> {
  return await fetchAuroHubJson<AuroHubPackageVersion>({
    baseUrl: params.baseUrl,
    path: `/api/v1/packages/${encodeURIComponent(params.name)}/versions/${encodeURIComponent(
      params.version,
    )}`,
    token: params.token,
    timeoutMs: params.timeoutMs,
    signal: params.signal,
  });
}

export async function fetchAuroHubPackageArtifact(
  params: AuroHubFetchOptions & {
    name: string;
    version: string;
  },
): Promise<AuroHubPackageArtifactResolverResponse> {
  return await fetchAuroHubJson<AuroHubPackageArtifactResolverResponse>({
    baseUrl: params.baseUrl,
    path: `/api/v1/packages/${encodeURIComponent(params.name)}/versions/${encodeURIComponent(
      params.version,
    )}/artifact`,
    token: params.token,
    timeoutMs: params.timeoutMs,
    signal: params.signal,
  });
}

export async function fetchAuroHubPackageSecurity(
  params: AuroHubFetchOptions & {
    name: string;
    version: string;
  },
): Promise<AuroHubPackageSecurityResponse> {
  const response = await fetchAuroHubJson<unknown>({
    baseUrl: params.baseUrl,
    path: `/api/v1/packages/${encodeURIComponent(params.name)}/versions/${encodeURIComponent(
      params.version,
    )}/security`,
    token: params.token,
    timeoutMs: params.timeoutMs,
    signal: params.signal,
  });
  return parseAuroHubPackageSecurityResponse(response);
}

export async function searchAuroHubPackages(
  params: AuroHubFetchOptions & {
    query: string;
    family?: AuroHubPackageFamily;
    isOfficial?: boolean;
    category?: string;
    limit?: number;
  },
): Promise<AuroHubPackageSearchResult[]> {
  const result = await fetchAuroHubJson<{ results: AuroHubPackageSearchResult[] }>({
    baseUrl: params.baseUrl,
    path: "/api/v1/packages/search",
    token: params.token,
    timeoutMs: params.timeoutMs,
    signal: params.signal,
    search: {
      q: params.query.trim(),
      family: params.family,
      isOfficial: params.isOfficial === undefined ? undefined : String(params.isOfficial),
      category: params.category,
      limit: params.limit ? String(params.limit) : undefined,
    },
  });
  return result.results ?? [];
}

export async function reportAuroHubPluginInstallTelemetry(
  params: AuroHubFetchOptions & {
    packageName: string;
    version?: string | null;
  },
): Promise<void> {
  return await reportAuroHubInstallTelemetry(params, () => {
    const packageName = normalizeOptionalString(params.packageName);
    return packageName
      ? {
          event: "plugin_install",
          packageName,
          version: params.version ?? undefined,
        }
      : undefined;
  });
}

export function resolveLatestVersionFromPackage(detail: AuroHubPackageDetail): string | null {
  return detail.package?.latestVersion ?? detail.package?.tags?.latest ?? null;
}
