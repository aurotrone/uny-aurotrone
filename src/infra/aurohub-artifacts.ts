import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import { normalizeOptionalString } from "@aurotrone/normalization-core/string-coerce";
import {
  createAuroHubError,
  readAuroHubBytes,
  withAuroHubResponse,
  resolveAuroHubBaseUrl,
  type AuroHubFetchOptions,
  type AuroHubRequestParams,
} from "./aurohub-client.js";
import { normalizeAuroHubSha256Hex } from "./aurohub-integrity.js";
import { sha256Hex } from "./crypto-digest.js";
import { createTempDownloadTarget } from "./temp-download.js";

const DEFAULT_GITHUB_CODELOAD_URL = "https://codeload.github.com";

export type AuroHubDownloadResult = {
  archivePath: string;
  integrity: string;
  sha256Hex: string;
  artifact: "archive" | "auropack";
  auropackHeaderSha256?: string;
  npmIntegrity?: string;
  npmShasum?: string;
  npmTarballName?: string;
  cleanup: () => Promise<void>;
};

async function stageAuroHubArchive(params: {
  prefix: string;
  fileName: string;
  bytes: Uint8Array;
  sha256Hex?: string;
  result?: Omit<AuroHubDownloadResult, "archivePath" | "integrity" | "sha256Hex" | "cleanup">;
}): Promise<AuroHubDownloadResult> {
  const sha256Digest = params.sha256Hex ?? sha256Hex(params.bytes);
  const target = await createTempDownloadTarget(params);
  try {
    await fs.writeFile(target.path, params.bytes);
    return {
      archivePath: target.path,
      integrity: `sha256-${Buffer.from(sha256Digest, "hex").toString("base64")}`,
      sha256Hex: sha256Digest,
      artifact: "archive",
      ...params.result,
      cleanup: target.cleanup,
    };
  } catch (error) {
    await target.cleanup().catch(() => undefined);
    throw error;
  }
}

async function fetchAuroHubArchive(params: AuroHubRequestParams, resourceLabel: string) {
  return await withAuroHubResponse(params, async ({ response, url, hasToken, releaseDeadline }) => {
    if (!response.ok) {
      throw await createAuroHubError(response, url, hasToken, params.timeoutMs);
    }
    releaseDeadline();
    const bytes = await readAuroHubBytes({
      response,
      timeoutMs: params.timeoutMs,
      resourceLabel,
    });
    return { bytes, headers: response.headers };
  });
}

export async function downloadAuroHubPackageArchive(
  params: AuroHubFetchOptions & {
    name: string;
    version?: string;
    tag?: string;
    artifact?: "archive" | "auropack";
  },
): Promise<AuroHubDownloadResult> {
  if (params.artifact === "auropack") {
    if (!params.version) {
      throw new Error("AuroPack package downloads require an explicit version.");
    }
    const { bytes, headers } = await fetchAuroHubArchive(
      {
        ...params,
        path: `/api/v1/packages/${encodeURIComponent(params.name)}/versions/${encodeURIComponent(
          params.version,
        )}/artifact/download`,
      },
      `AuroPack download for ${params.name}@${params.version}`,
    );
    const sha256Digest = sha256Hex(bytes);
    const npmIntegrity = `sha512-${createHash("sha512").update(bytes).digest("base64")}`;
    const npmShasum = createHash("sha1").update(bytes).digest("hex");
    const headerSha256 = normalizeAuroHubSha256Hex(
      headers.get("X-AuroHub-Artifact-Sha256") ?? headers.get("X-AuroHub-AuroPack-Sha256") ?? "",
    );
    if (!headerSha256) {
      throw new Error(
        `AuroHub AuroPack download for "${params.name}@${params.version}" is missing X-AuroHub-Artifact-Sha256.`,
      );
    }
    if (headerSha256 !== sha256Digest) {
      throw new Error(
        `AuroHub AuroPack download for "${params.name}@${params.version}" declared sha256 ${headerSha256}, got ${sha256Digest}.`,
      );
    }
    const headerNpmIntegrity = normalizeOptionalString(headers.get("X-AuroHub-Npm-Integrity"));
    if (headerNpmIntegrity && headerNpmIntegrity !== npmIntegrity) {
      throw new Error(
        `AuroHub AuroPack download for "${params.name}@${params.version}" declared npm integrity ${headerNpmIntegrity}, got ${npmIntegrity}.`,
      );
    }
    const headerNpmShasum = normalizeOptionalString(headers.get("X-AuroHub-Npm-Shasum"));
    if (headerNpmShasum && headerNpmShasum !== npmShasum) {
      throw new Error(
        `AuroHub AuroPack download for "${params.name}@${params.version}" declared npm shasum ${headerNpmShasum}, got ${npmShasum}.`,
      );
    }
    const npmTarballName =
      normalizeOptionalString(headers.get("X-AuroHub-Npm-Tarball-Name")) ??
      `${
        params.name
          .replace(/^@/, "")
          .replace(/[\\/]+/g, "-")
          .replace(/[^A-Za-z0-9._-]/g, "-") || "package"
      }-${params.version}.tgz`;
    return stageAuroHubArchive({
      prefix: "aurotrone-aurohub-auropack",
      fileName: npmTarballName,
      bytes,
      sha256Hex: sha256Digest,
      result: {
        artifact: "auropack",
        auropackHeaderSha256: headerSha256,
        npmIntegrity,
        npmShasum,
        npmTarballName,
      },
    });
  }
  const search = params.version
    ? { version: params.version }
    : params.tag
      ? { tag: params.tag }
      : undefined;
  const { bytes } = await fetchAuroHubArchive(
    {
      ...params,
      path: `/api/v1/packages/${encodeURIComponent(params.name)}/download`,
      search,
    },
    `package archive download for ${params.name}`,
  );
  return stageAuroHubArchive({
    prefix: "aurotrone-aurohub-package",
    fileName: `${params.name}.zip`,
    bytes,
  });
}

export async function downloadAuroHubSkillArchive(
  params: AuroHubFetchOptions & {
    slug: string;
    ownerHandle?: string;
    version?: string;
    tag?: string;
  },
): Promise<AuroHubDownloadResult> {
  const { bytes } = await fetchAuroHubArchive(
    {
      ...params,
      path: "/api/v1/download",
      search: {
        slug: params.slug,
        ownerHandle: params.ownerHandle,
        version: params.version,
        tag: params.version ? undefined : params.tag,
      },
    },
    `skill archive download for ${params.slug}`,
  );
  return stageAuroHubArchive({
    prefix: "aurotrone-aurohub-skill",
    fileName: `${params.slug}.zip`,
    bytes,
  });
}

export async function downloadAuroHubSkillArchiveUrl(
  params: AuroHubFetchOptions & {
    url: string;
  },
): Promise<AuroHubDownloadResult> {
  const providedToken = normalizeOptionalString(params.token);
  const requestUrl = new URL(params.url, `${resolveAuroHubBaseUrl(params.baseUrl)}/`);
  const registryOrigin = new URL(`${resolveAuroHubBaseUrl(params.baseUrl)}/`).origin;
  const skipAuth = providedToken == null && requestUrl.origin !== registryOrigin;
  const { bytes } = await fetchAuroHubArchive(
    {
      ...params,
      token: providedToken,
      skipAuth,
    },
    `skill archive download at ${requestUrl.pathname}`,
  );
  return stageAuroHubArchive({
    prefix: "aurotrone-aurohub-skill",
    fileName: "skill.zip",
    bytes,
  });
}

export async function downloadAuroHubGitHubSkillArchive(params: {
  repo: string;
  commit: string;
}): Promise<AuroHubDownloadResult> {
  const configuredBaseUrl =
    normalizeOptionalString(process.env.AUROHUB_GITHUB_CODELOAD_BASE_URL) ||
    DEFAULT_GITHUB_CODELOAD_URL;
  const baseUrl = configuredBaseUrl.replace(/\/+$/, "") || DEFAULT_GITHUB_CODELOAD_URL;
  const downloadUrl = new URL(`${baseUrl}/`);
  const basePath = downloadUrl.pathname.replace(/\/+$/, "");
  const repoPath = params.repo
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
  downloadUrl.pathname = `${basePath}/${repoPath}/zip/${encodeURIComponent(params.commit)}`;
  const { bytes } = await fetchAuroHubArchive(
    {
      url: downloadUrl.toString(),
      baseUrl,
      skipAuth: true,
    },
    `GitHub source archive for ${params.repo}@${params.commit}`,
  );
  return stageAuroHubArchive({
    prefix: "aurotrone-aurohub-github-skill",
    fileName: `${params.commit}.zip`,
    bytes,
  });
}
