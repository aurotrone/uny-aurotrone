import fs from "node:fs/promises";
import { flattenMarkdownToPlainText } from "@aurotrone/normalization-core/markdown-plain-text";
import { isRecord as isJsonObject } from "@aurotrone/normalization-core/record-coerce";
import { MAX_TEMPLATE_INLINE_PERSONALITY_BYTES } from "../../packages/gateway-protocol/src/template-source-limits.js";
import { stripFrontmatterBlock } from "../../packages/markdown-core/src/frontmatter.js";
import {
  downloadAuroHubPackageArchive,
  type AuroHubDownloadResult,
} from "../infra/aurohub-artifacts.js";
import { resolveAuroHubBaseUrl, type AuroHubFetchOptions } from "../infra/aurohub-client.js";
import { checkAuroHubPackageTrust } from "../infra/aurohub-install-trust.js";
import {
  fetchAuroHubPackageArtifact,
  fetchAuroHubPackageDetail,
  fetchAuroHubPackageSecurity,
  fetchAuroHubPackageVersion,
  fetchAuroHubTemplatesOverview,
  listAuroHubPackages,
  searchAuroHubPackages,
  type AuroHubTemplatesOverviewOptions,
} from "../infra/aurohub-packages.js";
import { withExtractedArchiveRoot } from "../infra/install-flow.js";
import { projectTemplateCatalogDependencies } from "./catalog-dependencies.js";
import {
  requirePublicTemplatePackage,
  projectCatalogEntry,
  projectPublicEntries,
  rankByInstalls,
} from "./aurohub-catalog-entry.js";
import type {
  AuroHubTemplateCatalogDetail,
  AuroHubTemplateCatalogEntry,
  AuroHubTemplateCatalogOverview,
} from "./aurohub-catalog-types.js";
import { parseTemplateManifestSummary } from "./aurohub-manifest-summary.js";
import {
  readAuroHubCatalogExcerpt,
  readAuroHubCatalogPreview,
  type AuroHubTemplateCatalogPreview,
} from "./aurohub-preview-content.js";
import {
  AUROHUB_TIMEOUT_MS,
  assertAuroHubDownloadIntegrity,
  readExactTemplateArtifact,
  type TemplateArtifactResponse,
  AuroHubSourceError,
  persistExtractedSource,
  readVerifiedArtifactSource,
  requireTemplateName,
  requireExactVersion,
  type ResolvedAuroHubSource,
} from "./aurohub-source-artifact.js";
import { templateDependencyInventory } from "./dependency-inventory.js";
import { separatePublicTemplateScripts } from "./public-scripts.js";
import { measureTemplateAddStage, startTemplateAddStage } from "./timings.js";

export type {
  AuroHubTemplateCatalogDetail,
  AuroHubTemplateCatalogEntry,
  AuroHubTemplateCatalogOverview,
} from "./aurohub-catalog-types.js";
export type { AuroHubTemplateCatalogPreview } from "./aurohub-preview-content.js";
export { AuroHubSourceError };

const CATALOG_PAGE_SIZE = 100;
const MAX_CATALOG_PAGES = 20;
const MAX_CONTENT_EXCERPT_CHARS = 2048;

function toCatalogExcerpt(content: string | undefined): string {
  return content ? flattenMarkdownToPlainText(content).slice(0, MAX_CONTENT_EXCERPT_CHARS) : "";
}

export type AuroHubCoordinate = { packageName: string; version: string };
type AcceptedTrust = Extract<Awaited<ReturnType<typeof checkAuroHubPackageTrust>>, { ok: true }>;
export type AuroHubTemplateTrust = {
  trustWarning?: string;
  riskAcknowledgementRequired: boolean;
  trustRecord: AcceptedTrust["trustInstallRecordFields"];
};

export async function listAuroHubTemplates(
  params: AuroHubFetchOptions & { limit?: number; category?: string; featured?: boolean } = {},
): Promise<AuroHubTemplateCatalogEntry[]> {
  const entries = new Map<string, AuroHubTemplateCatalogEntry>();
  const finish = () => {
    const result = [...entries.values()];
    return params.category && !params.featured ? result.toSorted(rankByInstalls) : result;
  };
  const seenCursors = new Set<string>();
  const requestedLimit =
    !params.category && params.limit && params.limit > 0 ? params.limit : undefined;
  let cursor: string | undefined;
  for (let page = 0; page < MAX_CATALOG_PAGES; page += 1) {
    const result = await listAuroHubPackages({
      ...params,
      family: "template",
      category: params.category,
      featured: params.featured,
      limit: Math.min(
        CATALOG_PAGE_SIZE,
        requestedLimit ? requestedLimit - entries.size : CATALOG_PAGE_SIZE,
      ),
      ...(cursor ? { cursor } : {}),
    });
    for (const entry of projectPublicEntries(result.items, params.baseUrl)) {
      entries.set(entry.packageName, entry);
      if (requestedLimit && entries.size >= requestedLimit) {
        return finish();
      }
    }
    if (result.nextCursor === null) {
      return finish();
    }
    if (!result.nextCursor || seenCursors.has(result.nextCursor)) {
      throw new AuroHubSourceError(
        "aurohub_catalog_cursor_invalid",
        "AuroHub returned a repeating catalog cursor.",
      );
    }
    seenCursors.add(result.nextCursor);
    cursor = result.nextCursor;
  }
  throw new AuroHubSourceError(
    "aurohub_catalog_too_large",
    "AuroHub returned too many catalog pages for this request.",
  );
}

export async function readAuroHubTemplatesOverview(
  params: AuroHubTemplatesOverviewOptions = {},
): Promise<AuroHubTemplateCatalogOverview | undefined> {
  const result = await fetchAuroHubTemplatesOverview(params);
  if (isJsonObject(result) && result.complete === false) {
    return undefined;
  }
  if (
    !isJsonObject(result) ||
    result.complete !== true ||
    !Array.isArray(result.featured) ||
    !Array.isArray(result.sections) ||
    !result.sections.every(
      (section) =>
        isJsonObject(section) &&
        typeof section.category === "string" &&
        Array.isArray(section.items),
    )
  ) {
    throw new AuroHubSourceError(
      "aurohub_catalog_invalid",
      "AuroHub returned a malformed Template overview.",
    );
  }
  const { limit = 8, includeCategoryEntries } = params;
  return {
    featured: projectPublicEntries(result.featured, params.baseUrl).slice(0, limit),
    sections: result.sections.map(({ category, items }) => {
      const projected = projectPublicEntries(items, params.baseUrl);
      if (includeCategoryEntries !== true || result.completeCategoryEntries !== true) {
        return { category, entries: projected.toSorted(rankByInstalls).slice(0, limit) };
      }
      const unique = new Map(projected.map((entry) => [entry.packageName, entry]));
      const ranked = [...unique.values()].toSorted(rankByInstalls);
      return { category, entries: ranked.slice(0, limit), additionalEntries: ranked.slice(limit) };
    }),
  };
}

export async function searchAuroHubTemplates(
  params: AuroHubFetchOptions & { query: string; limit?: number; category?: string },
): Promise<AuroHubTemplateCatalogEntry[]> {
  const query = params.query.trim();
  if (!query) {
    return await listAuroHubTemplates(params);
  }
  const results = await searchAuroHubPackages({
    ...params,
    query,
    family: "template",
    category: params.category,
    limit: params.limit ?? CATALOG_PAGE_SIZE,
  });
  const entries = projectPublicEntries(
    results.map((result) => result.package),
    params.baseUrl,
  );
  return params.category ? entries.toSorted(rankByInstalls) : entries;
}

export async function readAuroHubTemplateDetail(
  params: AuroHubFetchOptions & { packageName: string; version?: string; includeScripts?: boolean },
): Promise<AuroHubTemplateCatalogDetail> {
  requireTemplateName(params.packageName);
  if (params.version !== undefined) {
    requireExactVersion(params.version);
  }
  const packagePromise = fetchAuroHubPackageDetail({ ...params, name: params.packageName }).then(
    (detail) => requirePublicTemplatePackage(detail, params.packageName),
  );
  const versionPromise =
    params.version !== undefined
      ? Promise.resolve(params.version)
      : packagePromise.then((pkg) => {
          if (!pkg.latestVersion) {
            throw new AuroHubSourceError(
              "aurohub_version_unavailable",
              "AuroHub has no published version.",
            );
          }
          requireExactVersion(pkg.latestVersion);
          return pkg.latestVersion;
        });
  const releasePromise = versionPromise.then((version) =>
    fetchAuroHubPackageVersion({ ...params, name: params.packageName, version }),
  );
  const securityPromise = versionPromise
    .then((version) =>
      fetchAuroHubPackageSecurity({ ...params, name: params.packageName, version }),
    )
    .catch(() => undefined);
  const downloadAbort = new AbortController();
  const downloadPromise = versionPromise.then((version) =>
    downloadAuroHubPackageArchive({
      ...params,
      signal: params.signal
        ? AbortSignal.any([params.signal, downloadAbort.signal])
        : downloadAbort.signal,
      name: params.packageName,
      version,
      artifact: "auropack",
      timeoutMs: params.timeoutMs ?? AUROHUB_TIMEOUT_MS,
    }),
  );
  try {
    const [pkg, release, download, version] = await Promise.all([
      packagePromise,
      releasePromise,
      downloadPromise,
      versionPromise,
    ]);
    if (release.package?.name !== pkg.name || release.package.family !== "template") {
      throw new AuroHubSourceError(
        "aurohub_identity_mismatch",
        "AuroHub release identity changed.",
      );
    }
    if (!release.version || release.version.version !== version) {
      throw new AuroHubSourceError(
        "aurohub_version_unavailable",
        "AuroHub release identity changed.",
      );
    }
    const summary = parseTemplateManifestSummary(release.version.templateManifestSummary);
    const categories = Array.isArray(pkg.categories)
      ? pkg.categories.filter((category) => typeof category === "string" && category.length > 0)
      : [];
    const { contents } = await readAuroHubTemplateContents(
      {
        ...params,
        packageName: pkg.name,
        version,
      },
      undefined,
      {
        download,
        artifact: { package: release.package, version, artifact: release.version.artifact },
      },
    );
    const security = await securityPromise;
    return {
      ...projectCatalogEntry({ ...pkg, icon: release.version.icon }, params.baseUrl),
      version,
      agentId: summary.id,
      ...(summary.name ? { agentName: summary.name } : {}),
      ...(summary.description ? { agentDescription: summary.description } : {}),
      workspaceFiles: contents.instructions.length,
      skills: contents.skills.length,
      plugins: contents.integrations.filter((item) => item.kind === "plugin").length,
      mcpServers: contents.integrations.filter((item) => item.kind === "mcpServer").length,
      scheduledJobs: contents.automations.length,
      contents,
      ...(Number.isFinite(pkg.createdAt) ? { createdAtMs: Math.max(0, pkg.createdAt) } : {}),
      ...(categories.length ? { categories } : {}),
      ...(security?.package?.name === pkg.name && security.release?.version === version
        ? {
            security: {
              ...(security.verdict ? { verdict: security.verdict } : {}),
              auditUrl: security.securityAuditUrl,
            },
          }
        : {}),
    };
  } catch (error) {
    downloadAbort.abort(error);
    throw error;
  } finally {
    await downloadPromise.then(
      (download) => download.cleanup(),
      () => undefined,
    );
  }
}

export async function readAuroHubTemplatePreview(
  params: AuroHubFetchOptions &
    AuroHubCoordinate & {
      kind: AuroHubTemplateCatalogPreview["kind"];
      name: string;
    },
): Promise<AuroHubTemplateCatalogPreview> {
  requireTemplateName(params.packageName);
  requireExactVersion(params.version);
  const request = { ...params, name: params.packageName };
  const [detail, artifact] = await Promise.all([
    fetchAuroHubPackageDetail(request),
    fetchAuroHubPackageArtifact(request),
  ]);
  const pkg = requirePublicTemplatePackage(detail, params.packageName);
  const { preview } = await readAuroHubTemplateContents(
    { ...params, packageName: pkg.name },
    { kind: params.kind, name: params.name },
    { artifact },
  );
  if (!preview) {
    throw new AuroHubSourceError(
      "aurohub_preview_unavailable",
      "This item is not in the Template release.",
    );
  }
  return preview;
}

async function readPublicTemplate(params: Parameters<typeof readVerifiedArtifactSource>[0]) {
  const original = await readVerifiedArtifactSource(params);
  const { scripts, withheldSkillSources, withheldWorkspacePaths } =
    await separatePublicTemplateScripts(params.sourceRoot, original, "import");
  if (!withheldSkillSources.length && !withheldWorkspacePaths.length) {
    if (scripts.length) {
      original.source.scripts = scripts;
    }
    return original;
  }
  return readVerifiedArtifactSource({
    ...params,
    scripts,
    withheldWorkspacePaths,
    withheldSkillSources,
  });
}

async function readAuroHubTemplateContents(
  params: AuroHubFetchOptions & AuroHubCoordinate & { includeScripts?: boolean },
  requestedPreview: Pick<AuroHubTemplateCatalogPreview, "kind" | "name"> | undefined,
  prepared: {
    download?: AuroHubDownloadResult;
    artifact: TemplateArtifactResponse;
  },
): Promise<{
  contents: AuroHubTemplateCatalogDetail["contents"];
  preview?: AuroHubTemplateCatalogPreview;
}> {
  const expected = readExactTemplateArtifact(prepared.artifact, params);
  const download =
    prepared.download ??
    (await downloadAuroHubPackageArchive({
      name: params.packageName,
      version: params.version,
      artifact: "auropack",
      ...(params.baseUrl ? { baseUrl: params.baseUrl } : {}),
      ...(params.token ? { token: params.token } : {}),
      timeoutMs: params.timeoutMs ?? AUROHUB_TIMEOUT_MS,
    }));
  try {
    assertAuroHubDownloadIntegrity(download, expected);
    const artifactByteLength = (await fs.stat(download.archivePath)).size;
    const extracted = await withExtractedArchiveRoot({
      archivePath: download.archivePath,
      tempDirPrefix: "aurotrone-template-catalog-",
      timeoutMs: params.timeoutMs ?? AUROHUB_TIMEOUT_MS,
      rootMarkers: ["package.json", "AURO.md"],
      onExtracted: async (rootDir) => {
        const verified = await readPublicTemplate({
          sourceRoot: rootDir,
          packageName: params.packageName,
          version: params.version,
          artifactSha256: expected.sha256,
          artifactByteLength,
        });
        const manifest = verified.manifest;
        const instructions = [
          ...Object.entries(manifest.workspace.bootstrapFiles)
            .filter(([, declaration]) => Boolean(declaration))
            .map(([name, declaration]) => ({ name, source: declaration!.source })),
          ...manifest.workspace.files.map((file) => ({ name: file.path, source: file.source })),
        ];
        if (verified.packageBootstrap) {
          instructions.push({ name: "BOOTSTRAP.md", source: verified.packageBootstrap.sourcePath });
        }
        if (
          verified.templateMarkdownBody &&
          !instructions.some((file) => file.name === "SOUL.md")
        ) {
          instructions.push({ name: "SOUL.md", source: "AURO.md#body" });
        }
        const { skills, integrations } = projectTemplateCatalogDependencies(
          manifest,
          verified.snapshot.bundledSources,
        );
        let personalityMarkdown: string | undefined;
        const [describedInstructions, describedSkills] = requestedPreview
          ? [instructions, skills]
          : await Promise.all([
              Promise.all(
                instructions.map(async (instruction) => {
                  const preview = await readAuroHubCatalogExcerpt({
                    params,
                    requested: { kind: "instruction", name: instruction.name },
                    instructions,
                    skills,
                    verified,
                    rootDir,
                  });
                  const excerpt = toCatalogExcerpt(preview?.content);
                  if (
                    instruction.name === "SOUL.md" &&
                    preview &&
                    Buffer.byteLength(preview.content) <= MAX_TEMPLATE_INLINE_PERSONALITY_BYTES
                  ) {
                    personalityMarkdown = preview.content;
                  }
                  return { ...instruction, ...(excerpt ? { excerpt } : {}) };
                }),
              ),
              Promise.all(
                skills.map(async (skill) => {
                  const preview = await readAuroHubCatalogPreview({
                    params,
                    requested: { kind: "skill", name: skill.name },
                    instructions,
                    skills,
                    verified,
                    rootDir,
                  }).catch(() => undefined);
                  const excerpt = toCatalogExcerpt(
                    preview?.content ? stripFrontmatterBlock(preview.content) : undefined,
                  );
                  return { ...skill, ...(excerpt ? { excerpt } : {}) };
                }),
              ),
            ]);
        const preview = await readAuroHubCatalogPreview({
          params,
          requested: requestedPreview,
          instructions,
          skills,
          verified,
          rootDir,
        });
        return {
          ok: true as const,
          value: {
            contents: {
              ...(personalityMarkdown !== undefined ? { personalityMarkdown } : {}),
              ...(params.includeScripts && verified.source.scripts?.length
                ? { scripts: verified.source.scripts.map((s) => s.path) }
                : {}),
              instructions: describedInstructions,
              skills: describedSkills,
              integrations,
              automations: manifest.automations.map((job) => ({
                name: job.name || job.id,
                enabled: job.enabled ?? true,
                schedule: job.schedule.cron,
                timezone: job.schedule.timezone,
                message: job.message,
              })),
            },
            ...(preview ? { preview } : {}),
          },
        };
      },
    });
    if (!extracted.ok || !("value" in extracted)) {
      throw new AuroHubSourceError("aurohub_extract_failed", extracted.error);
    }
    return extracted.value;
  } finally {
    if (!prepared.download) {
      await download.cleanup();
    }
  }
}

type PersistAuroHubSource = () => Promise<ResolvedAuroHubSource>;

type AuroHubSourceRequest = AuroHubFetchOptions & {
  coordinate: { packageName: string; version?: string };
  mode: "preview" | "apply";
  acknowledgeAuroHubRisk?: boolean;
};

type FetchedAuroHubSource = {
  packageName: string;
  version: string;
  resolvedArtifact: ReturnType<typeof readExactTemplateArtifact>;
  trust: AuroHubTemplateTrust;
  download: AuroHubDownloadResult;
};

async function fetchAuroHubSource(params: AuroHubSourceRequest): Promise<FetchedAuroHubSource> {
  const requestedName = params.coordinate.packageName;
  requireTemplateName(requestedName);
  if (params.coordinate.version !== undefined) {
    requireExactVersion(params.coordinate.version);
  }
  const [detail, exactArtifact] = await measureTemplateAddStage("source.metadata", () =>
    Promise.all([
      measureTemplateAddStage("source.metadata.detail", () =>
        fetchAuroHubPackageDetail({ ...params, name: requestedName }),
      ),
      params.coordinate.version === undefined
        ? Promise.resolve(undefined)
        : fetchAuroHubPackageArtifact({
            ...params,
            name: requestedName,
            version: params.coordinate.version,
          }),
    ]),
  );

  const pkg = requirePublicTemplatePackage(detail, requestedName);
  const packageName = pkg.name;
  const version = params.coordinate.version ?? pkg.latestVersion;
  if (!version) {
    throw new AuroHubSourceError(
      "aurohub_version_unavailable",
      "AuroHub has no published version.",
    );
  }
  requireExactVersion(version);
  const artifact =
    exactArtifact ?? (await fetchAuroHubPackageArtifact({ ...params, name: packageName, version }));
  const resolvedArtifact = readExactTemplateArtifact(artifact, { packageName, version });
  const trust = await measureTemplateAddStage("source.trust", () =>
    checkAuroHubPackageTrust({
      subject: { kind: "template", packageName },
      version,
      expectedTemplateArtifact: {
        sha256: resolvedArtifact.sha256,
        npmIntegrity: resolvedArtifact.npmIntegrity,
        ...(resolvedArtifact.npmShasum !== undefined
          ? { npmShasum: resolvedArtifact.npmShasum }
          : {}),
      },
      baseUrl: params.baseUrl,
      token: params.token,
      timeoutMs: params.timeoutMs,
    }),
  );
  if (!trust.ok) {
    throw new AuroHubSourceError(trust.code ?? "aurohub_trust_failed", trust.error, trust.warning);
  }
  const riskAcknowledgementRequired =
    trust.trustInstallRecordFields.aurohubTrustDisposition === "review-required";
  if (params.mode === "apply" && riskAcknowledgementRequired && !params.acknowledgeAuroHubRisk) {
    throw new AuroHubSourceError(
      "aurohub_risk_acknowledgement_required",
      "Explicit acknowledgement is required for this AuroHub release.",
      trust.warning,
    );
  }
  const download = await measureTemplateAddStage("source.download", () =>
    downloadAuroHubPackageArchive({
      name: packageName,
      version,
      artifact: "auropack",
      baseUrl: params.baseUrl,
      token: params.token,
      timeoutMs: params.timeoutMs ?? AUROHUB_TIMEOUT_MS,
      ...(params.signal ? { signal: params.signal } : {}),
    }),
  );
  return {
    packageName,
    version,
    resolvedArtifact,
    trust: {
      ...(trust.warning ? { trustWarning: trust.warning } : {}),
      riskAcknowledgementRequired,
      trustRecord: trust.trustInstallRecordFields,
    },
    download,
  };
}

export type PrefetchedAuroHubSource = {
  claim: () => Promise<FetchedAuroHubSource>;
  discard: () => Promise<void>;
};

export function prefetchAuroHubSource(params: AuroHubSourceRequest): PrefetchedAuroHubSource {
  const abort = new AbortController();
  const fetched = fetchAuroHubSource({
    ...params,
    signal: params.signal ? AbortSignal.any([params.signal, abort.signal]) : abort.signal,
  });
  fetched.catch(() => undefined);
  let claimed = false;
  return {
    claim: () => {
      claimed = true;
      return fetched;
    },
    discard: async () => {
      if (claimed) {
        return;
      }
      claimed = true;
      abort.abort();
      await fetched.then(
        (source) => source.download.cleanup(),
        () => undefined,
      );
    },
  };
}

export async function withResolvedAuroHubSource<T>(
  params: AuroHubSourceRequest & {
    stateDir?: string;
    prefetched?: PrefetchedAuroHubSource;
    run: (
      source: ResolvedAuroHubSource,
      trust: AuroHubTemplateTrust,
      persistSource: PersistAuroHubSource,
    ) => Promise<T>;
  },
): Promise<{ value: T } & AuroHubTemplateTrust> {
  const {
    packageName,
    version,
    resolvedArtifact,
    trust: trustProjection,
    download,
  } = await (params.prefetched ? params.prefetched.claim() : fetchAuroHubSource(params));
  const expectedSha256 = resolvedArtifact.sha256;
  try {
    assertAuroHubDownloadIntegrity(download, resolvedArtifact);
    const artifactByteLength = (await fs.stat(download.archivePath)).size;
    using extraction = startTemplateAddStage("source.extract");
    const extracted = await withExtractedArchiveRoot({
      archivePath: download.archivePath,
      tempDirPrefix: "aurotrone-template-source-",
      timeoutMs: params.timeoutMs ?? AUROHUB_TIMEOUT_MS,
      rootMarkers: ["package.json", "AURO.md"],
      onExtracted: async (rootDir) => {
        extraction.end("ok");
        const artifactSource = await measureTemplateAddStage("source.verify", () =>
          readPublicTemplate({
            sourceRoot: rootDir,
            packageName,
            version,
            artifactSha256: expectedSha256,
            artifactByteLength,
          }),
        );
        if (
          params.baseUrl !== undefined &&
          resolveAuroHubBaseUrl(params.baseUrl) !== resolveAuroHubBaseUrl() &&
          templateDependencyInventory(artifactSource.manifest).length > 0
        ) {
          throw new AuroHubSourceError(
            "aurohub_registry_mismatch",
            "AuroHub Template dependencies require the configured registry.",
          );
        }
        let persistedSource: Promise<ResolvedAuroHubSource> | undefined;
        const persistSource: PersistAuroHubSource = async () => {
          if (params.mode !== "apply") {
            throw new AuroHubSourceError(
              "aurohub_preview_persistence_forbidden",
              "A AuroHub preview cannot persist package content.",
            );
          }
          persistedSource ??= (async () => {
            const sourceRoot = await measureTemplateAddStage("source.persist", () =>
              persistExtractedSource({
                rootDir,
                hasScripts: Boolean(artifactSource.source.scripts),
                archivePath: download.archivePath,
                artifactSha256: expectedSha256,
                artifactByteLength,
                stateDir: params.stateDir,
              }),
            );
            return await measureTemplateAddStage("source.verify", () =>
              readVerifiedArtifactSource({
                sourceRoot,
                scripts: artifactSource.source.scripts,
                withheldWorkspacePaths: artifactSource.source.withheldWorkspacePaths,
                withheldSkillSources: artifactSource.source.withheldSkillSources,
                packageName,
                version,
                artifactSha256: expectedSha256,
                artifactByteLength,
              }),
            );
          })();
          return await persistedSource;
        };
        return {
          ok: true as const,
          value: await params.run(artifactSource, trustProjection, persistSource),
        };
      },
    });
    if (!extracted.ok || !("value" in extracted)) {
      throw new AuroHubSourceError("aurohub_extract_failed", extracted.error);
    }
    return { value: extracted.value, ...trustProjection };
  } finally {
    await download.cleanup();
  }
}
