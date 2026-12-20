#!/usr/bin/env node

import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { isDeepStrictEqual, parseArgs } from "node:util";
import {
  AUROHUB_CHILD_WORKFLOW,
  readPackedAuroHubTransaction,
  resolvePackedAuroHubArtifactDir,
} from "./aurohub-parent-authorization.mjs";
import { authenticateOriginalPackedAuroHubSource } from "./aurohub-postpublish.mjs";
import {
  downloadExactActionsArtifactArchive,
  inspectActionsArtifactZipWithPolicy,
  readBoundedRegularFile,
  validateActionsArtifactBinding,
  validateActionsArtifactProducerJob,
} from "./lib/actions-artifact-archive.mjs";
import { readBoundedResponseText } from "./lib/bounded-response.mjs";
import { resolveAurotroneAuroHubPackageFamily } from "./lib/aurohub-package-family.mjs";
import {
  classifyAuroHubPublication,
  isPreparedAuroHubTrustedPublisher,
} from "./lib/aurohub-publication-state.mjs";
import { isRecord } from "./lib/record-shared.mjs";
import { runReleaseToolingGh, verifyReleaseToolingIdentity } from "./release-tooling-identity.mjs";

const REPOSITORY = "aurotrone/aurotrone";
const MANIFEST_FILE = "prepared-aurohub.json";
const MAX_MANIFEST_BYTES = 1024 * 1024;
const MAX_PACKAGE_BYTES = 120 * 1024 * 1024;
const MAX_PACKAGE_ZIP_BYTES = 130 * 1024 * 1024;
const SHA = /^[a-f0-9]{40}$/u;
const DIGEST = /^[a-f0-9]{64}$/u;
const ARTIFACT = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,254}$/u;
const VERSION = /^[0-9]{4}\.[1-9][0-9]*\.[1-9][0-9]*(?:-beta\.[1-9][0-9]*|-[1-9][0-9]*)?$/u;
const PRODUCER_KEYS =
  "repository runId runAttempt workflowPath workflowEvent workflowHeadBranch workflowSha".split(
    " ",
  );
const ARTIFACT_KEYS = "artifactId artifactName artifactDigest artifactSizeBytes".split(" ");
const PACKAGE_KEYS =
  "packageName packageDir version publishTag tarballName tarballSha256 tarballSizeBytes inventoryDigest".split(
    " ",
  );

function exactKeys(value, keys, label) {
  if (
    !isRecord(value) ||
    Object.keys(value).length !== keys.length ||
    keys.some((key) => !Object.hasOwn(value, key))
  ) {
    throw new Error(`${label} fields are invalid.`);
  }
}
function matches(value, pattern, label) {
  if (typeof value !== "string" || !pattern.test(value)) {
    throw new Error(`${label} is invalid.`);
  }
  return value;
}
function positive(value, maximum, label) {
  if (!Number.isSafeInteger(value) || value < 1 || value > maximum) {
    throw new Error(`${label} is invalid.`);
  }
}
function same(actual, expected, label) {
  if (!isDeepStrictEqual(actual, expected)) {
    throw new Error(`${label} mismatch.`);
  }
}
function pick(value, keys) {
  return Object.fromEntries(keys.map((key) => [key, value[key]]));
}
function producerFullRef(producer) {
  if (producer.workflowHeadBranch === "main") {
    return "refs/heads/main";
  }
  const ref = matches(
    producer.workflowHeadBranch,
    /^release-publish\/[a-f0-9]{12}-[1-9][0-9]*$/u,
    "Prepared AuroHub tooling ref",
  );
  if (!ref.startsWith(`release-publish/${producer.workflowSha.slice(0, 12)}-`)) {
    throw new Error("Prepared AuroHub tooling ref does not match its SHA.");
  }
  return `refs/tags/${ref}`;
}
function validateProducer(value) {
  exactKeys(value, PRODUCER_KEYS, "Prepared AuroHub producer");
  if (
    value.repository !== REPOSITORY ||
    value.workflowPath !== AUROHUB_CHILD_WORKFLOW ||
    value.workflowEvent !== "workflow_dispatch"
  ) {
    throw new Error("Prepared AuroHub producer repository or workflow mismatch.");
  }
  positive(value.runId, Number.MAX_SAFE_INTEGER, "Prepared AuroHub run ID");
  positive(value.runAttempt, Number.MAX_SAFE_INTEGER, "Prepared AuroHub run attempt");
  matches(value.workflowSha, SHA, "Prepared AuroHub tooling SHA");
  producerFullRef(value);
  return value;
}
function validateArtifact(value) {
  positive(value.artifactId, Number.MAX_SAFE_INTEGER, "Prepared AuroHub artifact ID");
  positive(value.artifactSizeBytes, MAX_PACKAGE_ZIP_BYTES, "Prepared AuroHub artifact size");
  matches(value.artifactName, ARTIFACT, "Prepared AuroHub artifact name");
  matches(value.artifactDigest, /^sha256:[a-f0-9]{64}$/u, "Prepared AuroHub artifact digest");
}
function validateDescriptor(value, toolingSha) {
  exactKeys(value, [...PRODUCER_KEYS, ...ARTIFACT_KEYS], "Prepared AuroHub artifact descriptor");
  validateProducer(pick(value, PRODUCER_KEYS));
  validateArtifact(value);
  if (toolingSha !== undefined) {
    same(value.workflowSha, toolingSha, "Prepared AuroHub tooling SHA");
  }
  return value;
}
function selectionEntry(entry) {
  if (entry.version?.includes("-alpha.") || entry.publishTag === "alpha") {
    throw new Error("Alpha releases are retired; use a beta prerelease instead.");
  }
  matches(entry.packageName, /^@aurotrone\/[a-z0-9][a-z0-9._-]*$/u, "Prepared AuroHub package name");
  matches(
    entry.packageDir,
    /^extensions\/[a-z0-9][a-z0-9._-]*$/u,
    "Prepared AuroHub package directory",
  );
  matches(entry.version, VERSION, "Prepared AuroHub package version");
  matches(entry.publishTag, /^(beta|latest)$/u, "Prepared AuroHub publication tag");
  return pick(entry, ["packageName", "packageDir", "version", "publishTag"]);
}
function validatePackage(entry) {
  exactKeys(entry, [...PACKAGE_KEYS, ...ARTIFACT_KEYS], "Prepared AuroHub package");
  selectionEntry(entry);
  validateArtifact(entry);
  matches(entry.tarballName, /^[A-Za-z0-9][A-Za-z0-9._-]*\.tgz$/u, "Prepared AuroHub tarball name");
  matches(entry.tarballSha256, DIGEST, "Prepared AuroHub tarball digest");
  matches(entry.inventoryDigest, DIGEST, "Prepared AuroHub inventory digest");
  positive(entry.tarballSizeBytes, MAX_PACKAGE_BYTES, "Prepared AuroHub tarball size");
  return entry;
}
function orderedSelection(matrix) {
  if (!Array.isArray(matrix) || matrix.length > 512) {
    throw new Error("Prepared AuroHub package selection is invalid.");
  }
  const selection = matrix
    .map(selectionEntry)
    .toSorted((left, right) => left.packageName.localeCompare(right.packageName));
  if (new Set(selection.map((entry) => entry.packageName)).size !== selection.length) {
    throw new Error("Prepared AuroHub package selection contains duplicates.");
  }
  return selection;
}
function preparedPackageArtifactName(entry, producer) {
  const packageName = entry.packageName.slice(1).replace("/", "-");
  return `aurohub-package-${packageName}-${entry.version}-${producer.runId}-${producer.runAttempt}`;
}
export function preparedAuroHubArtifactName(candidateSha, producer) {
  matches(candidateSha, SHA, "Prepared AuroHub candidate SHA");
  validateProducer(producer);
  return `aurohub-prepared-${candidateSha.slice(0, 12)}-${producer.runId}-${producer.runAttempt}`;
}
export function validatePreparedAuroHubManifest(value, { descriptor, candidateSha }) {
  exactKeys(
    value,
    ["schemaVersion", "kind", "candidateSha", "producer", "selectionMode", "packages"],
    "Prepared AuroHub manifest",
  );
  if (value.schemaVersion !== 1 || value.kind !== "aurotrone-aurohub-prepared") {
    throw new Error("Unsupported prepared AuroHub manifest.");
  }
  matches(value.selectionMode, /^(selected|all-publishable)$/u, "Prepared AuroHub selection mode");
  validateDescriptor(descriptor);
  matches(value.candidateSha, SHA, "Prepared AuroHub candidate SHA");
  same(value.candidateSha, candidateSha, "Prepared AuroHub candidate SHA");
  validateProducer(value.producer);
  same(value.producer, pick(descriptor, PRODUCER_KEYS), "Prepared AuroHub producer");
  same(
    descriptor.artifactName,
    preparedAuroHubArtifactName(candidateSha, value.producer),
    "Prepared AuroHub manifest artifact name",
  );
  if (!Array.isArray(value.packages) || value.packages.length > 512) {
    throw new Error("Prepared AuroHub manifest package count is invalid.");
  }
  value.packages.forEach((entry) => {
    validatePackage(entry);
    same(
      entry.artifactName,
      preparedPackageArtifactName(entry, value.producer),
      "Prepared AuroHub package artifact producer attempt",
    );
  });
  const selection = orderedSelection(value.packages);
  same(
    value.packages.map((entry) => entry.packageName),
    selection.map((entry) => entry.packageName),
    "Prepared AuroHub package order",
  );
  if (
    new Set(value.packages.map((entry) => entry.artifactId)).size !== value.packages.length ||
    new Set(value.packages.map((entry) => entry.artifactName)).size !== value.packages.length
  ) {
    throw new Error("Prepared AuroHub package artifacts are duplicated.");
  }
  return value;
}

function api(path) {
  const raw = runReleaseToolingGh(["api", `repos/${REPOSITORY}/${path}`, "--method", "GET"]);
  if (Buffer.byteLength(raw) > 4 * 1024 * 1024) {
    throw new Error("Prepared AuroHub GitHub metadata exceeds its limit.");
  }
  return JSON.parse(raw);
}
function verifyProducerTooling(producer, runGhJson) {
  verifyReleaseToolingIdentity({
    repository: REPOSITORY,
    workflowRef: producer.workflowHeadBranch,
    workflowFullRef: producerFullRef(producer),
    workflowSha: producer.workflowSha,
    runGh: (args) => JSON.stringify(runGhJson(args[1].replace(`repos/${REPOSITORY}/`, ""))),
  });
}
function workflowRunForProducer(run, producer) {
  const [workflowPath, ...qualifiedRef] = String(run.path).split("@");
  if (qualifiedRef.length > 0 && qualifiedRef.join("@") !== producerFullRef(producer)) {
    throw new Error("Prepared AuroHub producer full ref mismatch.");
  }
  return { ...run, path: workflowPath };
}
async function downloadBoundArtifact({
  descriptor,
  token,
  fetchImpl,
  runGhJson = api,
  maxBytes,
  archivePath,
}) {
  validateDescriptor(descriptor);
  const run = runGhJson(`actions/runs/${descriptor.runId}/attempts/${descriptor.runAttempt}`);
  const artifact = runGhJson(`actions/artifacts/${descriptor.artifactId}`);
  validateActionsArtifactBinding({
    expected: { ...descriptor, runStatePolicy: "completed-success" },
    artifactMetadata: artifact,
    workflowRun: workflowRunForProducer(run, descriptor),
  });
  return await downloadExactActionsArtifactArchive({
    expected: { ...descriptor, artifactExpiresAt: artifact.expires_at },
    token,
    fetchImpl,
    archivePath,
    maxArchiveBytes: maxBytes,
  });
}
export async function downloadPreparedAuroHubRelease(options) {
  const {
    descriptor,
    candidateSha,
    toolingSha,
    selectionMode,
    plugins,
    token,
    fetchImpl,
    runGhJson = api,
    archivePath,
  } = options;
  validateDescriptor(descriptor, toolingSha);
  verifyProducerTooling(descriptor, runGhJson);
  const { archiveBytes } = await downloadBoundArtifact({
    descriptor,
    token,
    fetchImpl,
    runGhJson,
    archivePath,
    maxBytes: MAX_MANIFEST_BYTES,
  });
  const files = inspectActionsArtifactZipWithPolicy(archiveBytes, {
    expectedEntries: [MANIFEST_FILE],
    maxArchiveBytes: MAX_MANIFEST_BYTES,
    maxExpandedBytes: MAX_MANIFEST_BYTES,
    maxEntryBytes: () => MAX_MANIFEST_BYTES,
  });
  const manifest = validatePreparedAuroHubManifest(
    JSON.parse(files.get(MANIFEST_FILE).toString("utf8")),
    { descriptor, candidateSha },
  );
  matches(selectionMode, /^(selected|all-publishable)$/u, "Requested AuroHub selection mode");
  same(manifest.selectionMode, selectionMode, "Prepared AuroHub selection mode");
  const requested = (
    typeof plugins === "string" ? plugins.split(",").filter(Boolean) : (plugins ?? [])
  )
    .map((name) => matches(name, /^@aurotrone\/[a-z0-9][a-z0-9._-]*$/u, "Requested AuroHub package"))
    .toSorted((left, right) => left.localeCompare(right));
  if (selectionMode === "all-publishable") {
    if (requested.length > 0) {
      throw new Error("All-publishable AuroHub promotion must not narrow the prepared selection.");
    }
  } else {
    same(
      requested,
      manifest.packages.map((entry) => entry.packageName),
      "Prepared AuroHub full package selection",
    );
  }
  return manifest;
}
async function preparedPackagePublication(entry, fetchImpl, requireAbsent = false) {
  const packageUrl = `https://aurohub.ai/api/v1/packages/${encodeURIComponent(entry.packageName)}`;
  const publisherRepair =
    "Complete bootstrap or trusted-publisher repair through the existing Plugin AuroHub New owner before preparing again.";
  const signal = AbortSignal.timeout(30_000);
  const versionUrl = `${packageUrl}/versions/${encodeURIComponent(entry.version)}`;
  let publication;
  if (requireAbsent) {
    const response = await fetchImpl(`${versionUrl}/publication`, { signal, redirect: "error" });
    if (response.status !== 200) {
      await response.body?.cancel().catch(() => undefined);
      throw new Error(
        `Original AuroHub authoritative publication read returned HTTP ${response.status}.`,
      );
    }
    publication = classifyAuroHubPublication(
      JSON.parse(
        await readBoundedResponseText(response, "Original AuroHub publication", 64 * 1024, {
          signal,
        }),
      ),
      { name: entry.packageName, version: entry.version },
    );
    if (publication?.state !== "absent") {
      throw new Error(
        `Original AuroHub publication is not absent: ${entry.packageName} (${publication?.state ?? "unknown"}).`,
      );
    }
  }
  for (const suffix of requireAbsent ? [] : ["/publication", ""]) {
    const response = await fetchImpl(`${versionUrl}${suffix}`, { signal });
    if (response.status === 200 && suffix) {
      publication = classifyAuroHubPublication(
        JSON.parse(
          await readBoundedResponseText(response, "Prepared AuroHub publication", 64 * 1024, {
            signal,
          }),
        ),
        { name: entry.packageName, version: entry.version },
      );
      if (publication) {
        break;
      }
    } else {
      await response.body?.cancel().catch(() => undefined);
      if (response.status !== 200 && response.status !== 404) {
        throw new Error(
          `Cannot resolve prepared AuroHub version ${entry.packageName}@${entry.version}: HTTP ${response.status}.`,
        );
      }
      if (!suffix) {
        publication = { state: response.status === 200 ? "published" : "absent" };
        break;
      }
    }
  }
  if (publication.state === "pending" || publication.state === "failed") {
    return publication;
  }
  const publisherResponse = await fetchImpl(`${packageUrl}/trusted-publisher`, { signal });
  if (!publisherResponse.ok) {
    await publisherResponse.body?.cancel().catch(() => undefined);
    throw new Error(
      `Prepared AuroHub trusted publisher is unavailable for ${entry.packageName}: HTTP ${publisherResponse.status}.${publisherResponse.status === 404 ? ` ${publisherRepair}` : ""}`,
    );
  }
  const publisher = JSON.parse(
    await readBoundedResponseText(
      publisherResponse,
      "Prepared AuroHub trusted publisher",
      64 * 1024,
      { signal },
    ),
  ).trustedPublisher;
  if (!isPreparedAuroHubTrustedPublisher(publisher)) {
    throw new Error(
      `Prepared AuroHub trusted publisher is missing or mismatched for ${entry.packageName}. ${publisherRepair}`,
    );
  }
  return publication;
}

const ORIGINAL_PACKED_KIND = "aurotrone-aurohub-original-packed";
function isOriginalPacked(descriptor) {
  return descriptor?.kind === ORIGINAL_PACKED_KIND;
}
async function originalPackedSource(options) {
  const { descriptor, env = process.env } = options;
  exactKeys(descriptor, ["kind", "request"], "Original AuroHub descriptor");
  same(descriptor.kind, ORIGINAL_PACKED_KIND, "Original AuroHub descriptor kind");
  exactKeys(descriptor.request, ["ref", "inputs"], "Original AuroHub request");
  same(descriptor.request.ref, env.GITHUB_REF_NAME, "Original AuroHub request ref");
  const source = await authenticateOriginalPackedAuroHubSource({
    event: descriptor.request,
    actualEvent: options.event,
    env,
    fetchImpl: options.fetchImpl,
    runGh:
      options.runGh ??
      (options.runGhJson
        ? (args) => JSON.stringify(options.runGhJson(args[1].replace(`repos/${REPOSITORY}/`, "")))
        : undefined),
    evidenceClient: options.evidenceClient,
  });
  if (source) {
    if (options.candidateSha !== undefined) {
      same(source.identity.candidateSha, options.candidateSha, "Original AuroHub candidate SHA");
    }
    if (options.toolingSha !== undefined) {
      same(env.GITHUB_WORKFLOW_SHA, options.toolingSha, "Original AuroHub current tooling SHA");
    }
    if (options.selectionMode !== undefined) {
      const names = source.packages.map((entry) => entry.name).toSorted();
      const requested =
        typeof options.plugins === "string"
          ? options.plugins
              .split(/[,\s]+/u)
              .filter(Boolean)
              .toSorted()
          : (options.plugins ?? []).toSorted();
      if (options.selectionMode === "selected") {
        same(requested, names, "Original AuroHub selected packages");
      } else if (
        options.selectionMode !== "all-publishable" ||
        requested.length ||
        descriptor.request.inputs.plugins
      ) {
        throw new Error("Original AuroHub selection mode mismatch.");
      }
    }
  }
  return source;
}

function originalSourcePackage(file) {
  if (
    file.encoding !== "base64" ||
    typeof file.content !== "string" ||
    !Number.isSafeInteger(file.size) ||
    file.size > MAX_MANIFEST_BYTES
  ) {
    throw new Error("Original AuroHub source package metadata is invalid.");
  }
  return JSON.parse(Buffer.from(file.content, "base64").toString("utf8"));
}
function originalPackageDirectories(source, runGhJson) {
  const root = runGhJson(`git/trees/${source.identity.candidateSha}`);
  const extensions = root.tree?.filter(
    (entry) => entry.path === "extensions" && entry.type === "tree",
  );
  if (root.truncated || extensions?.length !== 1) {
    throw new Error("Original AuroHub source extensions tree is missing or ambiguous.");
  }
  const tree = runGhJson(`git/trees/${extensions[0].sha}`);
  if (tree.truncated || !Array.isArray(tree.tree)) {
    throw new Error("Original AuroHub source directory inventory is incomplete.");
  }
  const result = new Map();
  for (const directory of tree.tree.filter(
    (entry) => entry.type === "tree" && /^[a-z0-9][a-z0-9._-]*$/u.test(entry.path),
  )) {
    const children = runGhJson(`git/trees/${directory.sha}`);
    if (children.truncated || !Array.isArray(children.tree)) {
      throw new Error("Original AuroHub source directory inventory is incomplete.");
    }
    const files = children.tree.filter((entry) => entry.path === "package.json");
    if (files.length === 0) {
      continue;
    }
    if (files.length !== 1 || files[0].type !== "blob" || files[0].mode !== "100644") {
      throw new Error("Original AuroHub source package is not a regular file.");
    }
    const packageDir = `extensions/${directory.path}`;
    const manifest = originalSourcePackage(
      runGhJson(`contents/${packageDir}/package.json?ref=${source.identity.candidateSha}`),
    );
    if (result.has(manifest.name)) {
      throw new Error("Original AuroHub source package names are ambiguous.");
    }
    result.set(manifest.name, packageDir);
  }
  return result;
}
function originalPreparedEntry(entry, source, packageDir) {
  const artifact = source.artifacts.find((item) => item.name === entry.artifactName);
  return {
    ...selectionEntry({
      packageName: entry.name,
      packageDir,
      version: entry.version,
      publishTag: entry.version.includes("-beta.") ? "beta" : "latest",
    }),
    artifactId: artifact.id,
    artifactName: artifact.name,
    artifactDigest: artifact.digest,
    artifactSizeBytes: artifact.size_in_bytes,
    tarballSha256: entry.artifactSha256,
    tarballSizeBytes: entry.artifactSize,
    inventoryDigest: entry.inventoryDigest,
  };
}
export async function createOriginalPackedAuroHubDescriptor(options) {
  const descriptor = { kind: ORIGINAL_PACKED_KIND, request: options.request };
  const source = await originalPackedSource({ ...options, descriptor });
  if (!source) {
    return null;
  }
  await checkOriginalAbsent(source, options.fetchImpl ?? fetch);
  return descriptor;
}
async function checkOriginalAbsent(source, fetchImpl) {
  for (const entry of source.packages) {
    await preparedPackagePublication(
      { packageName: entry.name, version: entry.version },
      fetchImpl,
      true,
    );
  }
  await source.revalidateAuthority();
}
export async function checkOriginalPackedAuroHubAbsent(options) {
  const source = await originalPackedSource(options);
  if (!source) {
    throw new Error(
      "Original AuroHub publisher was attempted; use recovery, not initial publication.",
    );
  }
  await checkOriginalAbsent(source, options.fetchImpl ?? fetch);
  return { state: "absent" };
}

export async function resolvePreparedAuroHubMatrix(options) {
  if (isOriginalPacked(options.descriptor)) {
    const source = await originalPackedSource(options);
    if (!source) {
      throw new Error(
        "Original AuroHub publisher was attempted; use recovery, not initial publication.",
      );
    }
    const directories = originalPackageDirectories(source, options.runGhJson ?? api);
    const matrix = [];
    for (const transaction of source.packages) {
      const entry = originalPreparedEntry(transaction, source, directories.get(transaction.name));
      const publication = await preparedPackagePublication(entry, options.fetchImpl ?? fetch, true);
      matrix.push({
        ...selectionEntry(entry),
        artifactName: entry.artifactName,
        alreadyPublished: false,
        family: resolveAurotroneAuroHubPackageFamily(entry.packageName),
        publication,
        prepared: entry,
      });
    }
    return matrix;
  }
  const manifest = await downloadPreparedAuroHubRelease(options);
  const matrix = [];
  for (let index = 0; index < manifest.packages.length; index += 8) {
    const entries = await Promise.allSettled(
      manifest.packages.slice(index, index + 8).map(async (entry) => {
        const publication = await preparedPackagePublication(entry, options.fetchImpl ?? fetch);
        return Object.assign(selectionEntry(entry), {
          artifactName: entry.artifactName,
          alreadyPublished: publication.state === "published",
          family: resolveAurotroneAuroHubPackageFamily(entry.packageName),
          publication,
          prepared: entry,
        });
      }),
    );
    for (const result of entries) {
      if (result.status === "fulfilled") {
        matrix.push(result.value);
      }
    }
    const failure = entries.find((result) => result.status === "rejected");
    if (failure) {
      throw failure.reason;
    }
  }
  return matrix;
}
function verifyRestoredPackage(directory, entry, artifactName) {
  const actual = readPackedAuroHubTransaction({
    artifactDir: directory,
    packageName: entry.packageName,
    version: entry.version,
    artifactName,
  });
  same(
    actual,
    {
      name: entry.packageName,
      version: entry.version,
      inventoryDigest: entry.inventoryDigest,
      artifactName,
      artifactSha256: entry.tarballSha256,
      artifactSize: entry.tarballSizeBytes,
    },
    "Restored AuroHub package bytes and inventory",
  );
}
export async function restorePreparedAuroHubPackage(options) {
  const { descriptor, entry, outputDir, token, fetchImpl, runGhJson = api } = options;
  const original = isOriginalPacked(descriptor);
  let originalSource;
  if (original) {
    originalSource = await originalPackedSource(options);
    const transaction = originalSource?.packages.find((item) => item.name === entry.packageName);
    if (!transaction) {
      throw new Error("Original AuroHub package is not selected by the authenticated request.");
    }
    selectionEntry(entry);
    const manifest = originalSourcePackage(
      runGhJson(
        `contents/${entry.packageDir}/package.json?ref=${originalSource.identity.candidateSha}`,
      ),
    );
    same(manifest.name, transaction.name, "Original AuroHub source package directory");
    same(
      entry,
      originalPreparedEntry(transaction, originalSource, entry.packageDir),
      "Original AuroHub prepared entry",
    );
    await preparedPackagePublication(entry, fetchImpl ?? fetch, true);
  } else {
    validateDescriptor(descriptor, options.toolingSha);
    validatePackage(entry);
  }
  const artifactName = options.artifactName ?? entry.artifactName;
  matches(artifactName, ARTIFACT, "Restored AuroHub artifact name");
  if (!original) {
    verifyProducerTooling(descriptor, runGhJson);
  }
  const source = { ...pick(descriptor, PRODUCER_KEYS), ...pick(entry, ARTIFACT_KEYS) };
  mkdirSync(dirname(outputDir), { recursive: true });
  const { archiveBytes } = original
    ? await downloadExactActionsArtifactArchive({
        expected: {
          ...entry,
          repository: REPOSITORY,
          runId: originalSource.child.id,
          workflowSha: originalSource.child.head_sha,
          artifactExpiresAt: originalSource.artifacts.find((item) => item.id === entry.artifactId)
            .expires_at,
        },
        token,
        fetchImpl,
        archivePath: options.archivePath,
        maxArchiveBytes: MAX_PACKAGE_ZIP_BYTES,
      })
    : await downloadBoundArtifact({
        descriptor: source,
        token,
        fetchImpl,
        runGhJson,
        archivePath: options.archivePath,
        maxBytes: MAX_PACKAGE_ZIP_BYTES,
      });
  const files = inspectActionsArtifactZipWithPolicy(archiveBytes, {
    ...(original
      ? {
          minEntries: 1,
          maxEntries: 1,
          allowPath: (name) => /^[A-Za-z0-9][A-Za-z0-9._-]*\.tgz$/u.test(name),
        }
      : { expectedEntries: [entry.tarballName] }),
    maxArchiveBytes: MAX_PACKAGE_ZIP_BYTES,
    maxExpandedBytes: MAX_PACKAGE_BYTES,
    maxEntryBytes: () => MAX_PACKAGE_BYTES,
  });
  const tarballName = original ? files.keys().next().value : entry.tarballName;
  if (original) {
    await checkOriginalAbsent(originalSource, fetchImpl ?? fetch);
  }
  const existing = lstatSync(outputDir, { throwIfNoEntry: false });
  if (existing) {
    if (!existing.isDirectory() || existing.isSymbolicLink()) {
      throw new Error("Restored AuroHub output must be a regular directory.");
    }
    verifyRestoredPackage(outputDir, entry, artifactName);
  } else {
    const staging = mkdtempSync(`${outputDir}.download-`);
    try {
      writeFileSync(join(staging, tarballName), files.get(tarballName), {
        flag: "wx",
        mode: 0o600,
      });
      verifyRestoredPackage(staging, entry, artifactName);
      renameSync(staging, outputDir);
    } finally {
      rmSync(staging, { recursive: true, force: true });
    }
  }
  return {
    packageName: entry.packageName,
    tarballSha256: entry.tarballSha256,
    inventoryDigest: entry.inventoryDigest,
  };
}
export function createPreparedAuroHubManifest({
  candidateSha,
  producer,
  selectionMode,
  matrix,
  directory,
  artifacts,
  workflowRun,
  workflowJobs,
}) {
  validateProducer(producer);
  matches(selectionMode, /^(selected|all-publishable)$/u, "Prepared AuroHub selection mode");
  const packages = orderedSelection(matrix).map((selected) => {
    const entry = matrix.find((item) => item.packageName === selected.packageName);
    if (entry.artifactName !== preparedPackageArtifactName(entry, producer)) {
      throw new Error(
        "Prepared AuroHub package artifact does not bind its exact producer attempt; rerun all preparation jobs.",
      );
    }
    const artifactMatches = artifacts.filter((artifact) => artifact.name === entry.artifactName);
    if (artifactMatches.length !== 1) {
      throw new Error(`Prepared AuroHub artifact is missing or ambiguous: ${entry.artifactName}.`);
    }
    const artifact = artifactMatches[0];
    const expected = {
      ...producer,
      artifactId: artifact.id,
      artifactName: artifact.name,
      artifactDigest: artifact.digest,
      artifactSizeBytes: artifact.size_in_bytes,
      runStatePolicy: "same-run-producer-success",
      consumerRunAttempt: producer.runAttempt,
      producerJobName: `Pack AuroHub package (${entry.packageName})`,
    };
    validateActionsArtifactBinding({
      expected,
      artifactMetadata: artifact,
      workflowRun: workflowRunForProducer(workflowRun, producer),
    });
    validateActionsArtifactProducerJob({ expected, workflowJobs });
    const artifactDir = resolvePackedAuroHubArtifactDir({
      directory,
      artifactName: entry.artifactName,
      matrixSize: matrix.length,
    });
    const transaction = readPackedAuroHubTransaction({
      artifactDir,
      artifactName: entry.artifactName,
      packageName: entry.packageName,
      version: entry.version,
    });
    return validatePackage({
      ...selected,
      artifactId: artifact.id,
      artifactName: artifact.name,
      artifactDigest: artifact.digest,
      artifactSizeBytes: artifact.size_in_bytes,
      tarballName: readdirSync(artifactDir)[0],
      tarballSha256: transaction.artifactSha256,
      tarballSizeBytes: transaction.artifactSize,
      inventoryDigest: transaction.inventoryDigest,
    });
  });
  return {
    schemaVersion: 1,
    kind: "aurotrone-aurohub-prepared",
    candidateSha: matches(candidateSha, SHA, "Prepared AuroHub candidate SHA"),
    producer,
    selectionMode,
    packages,
  };
}
function readJson(file) {
  return JSON.parse(
    readBoundedRegularFile(file, { label: file, maxBytes: MAX_MANIFEST_BYTES }).toString("utf8"),
  );
}
function listRunInventory(path, field) {
  const entries = [];
  for (let page = 1; page <= 20; page++) {
    const result = api(`${path}?per_page=100&page=${page}`);
    if (
      !Array.isArray(result[field]) ||
      !Number.isSafeInteger(result.total_count) ||
      result.total_count < 0 ||
      result.total_count > 2000
    ) {
      throw new Error(`Prepared AuroHub ${field} inventory is invalid.`);
    }
    entries.push(...result[field]);
    if (entries.length === result.total_count) {
      return { total_count: result.total_count, [field]: entries };
    }
    if (result[field].length === 0 || entries.length > result.total_count) {
      break;
    }
  }
  throw new Error(`Prepared AuroHub ${field} inventory is incomplete.`);
}
async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: Object.fromEntries(
      ["descriptor", "matrix", "directory", "output", "package", "request"].map((key) => [
        key,
        { type: "string" },
      ]),
    ),
  });
  const env = process.env;
  let result;
  if (positionals[0] === "original") {
    result = await createOriginalPackedAuroHubDescriptor({
      request: readJson(values.request),
      env,
      candidateSha: env.TARGET_SHA,
    });
  } else if (positionals[0] === "check-absent") {
    result = await checkOriginalPackedAuroHubAbsent({
      descriptor: readJson(values.descriptor),
      env,
      candidateSha: env.TARGET_SHA,
    });
  } else if (positionals[0] === "seal") {
    const producer = validateProducer({
      repository: env.GITHUB_REPOSITORY,
      runId: Number(env.GITHUB_RUN_ID),
      runAttempt: Number(env.GITHUB_RUN_ATTEMPT),
      workflowPath: AUROHUB_CHILD_WORKFLOW,
      workflowEvent: env.GITHUB_EVENT_NAME,
      workflowHeadBranch: env.GITHUB_REF_NAME,
      workflowSha: env.GITHUB_WORKFLOW_SHA,
    });
    if (
      env.DRY_RUN !== "true" ||
      env.GITHUB_WORKFLOW_REF !==
        `${REPOSITORY}/${AUROHUB_CHILD_WORKFLOW}@${producerFullRef(producer)}`
    ) {
      throw new Error("Prepared AuroHub artifacts must be sealed by the validation-only workflow.");
    }
    result = createPreparedAuroHubManifest({
      candidateSha: env.TARGET_SHA,
      producer,
      selectionMode: env.PUBLISH_SCOPE,
      matrix: readJson(values.matrix),
      directory: values.directory,
      artifacts: listRunInventory(`actions/runs/${producer.runId}/artifacts`, "artifacts")
        .artifacts,
      workflowRun: api(`actions/runs/${producer.runId}/attempts/${producer.runAttempt}`),
      workflowJobs: listRunInventory(
        `actions/runs/${producer.runId}/attempts/${producer.runAttempt}/jobs`,
        "jobs",
      ),
    });
    writeFileSync(
      env.GITHUB_OUTPUT,
      `artifact_name=${preparedAuroHubArtifactName(env.TARGET_SHA, producer)}\n`,
      { flag: "a" },
    );
  } else if (positionals[0] === "resolve") {
    result = await resolvePreparedAuroHubMatrix({
      descriptor: readJson(values.descriptor),
      candidateSha: env.TARGET_SHA,
      toolingSha: env.GITHUB_WORKFLOW_SHA,
      selectionMode: env.PUBLISH_SCOPE,
      plugins: env.RELEASE_PLUGINS,
      token: env.GH_TOKEN,
    });
  } else if (positionals[0] === "restore") {
    const selected = readJson(values.package);
    same(
      selectionEntry(selected),
      selectionEntry(selected.prepared),
      "Prepared AuroHub package selection",
    );
    result = await restorePreparedAuroHubPackage({
      descriptor: readJson(values.descriptor),
      entry: selected.prepared,
      artifactName: selected.artifactName,
      candidateSha: env.TARGET_SHA,
      selectionMode: env.PUBLISH_SCOPE,
      plugins: env.RELEASE_PLUGINS,
      toolingSha: env.GITHUB_WORKFLOW_SHA,
      outputDir: values.directory,
      token: env.GH_TOKEN,
    });
  } else {
    throw new Error("Expected original, check-absent, seal, resolve, or restore.");
  }
  if (values.output) {
    mkdirSync(dirname(values.output), { recursive: true });
    writeFileSync(values.output, `${JSON.stringify(result)}\n`, { flag: "wx" });
  }
}
if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  try {
    await main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    console.error("[aurohub-prepared-artifact] FAILED (exit 1)");
    process.exitCode = 1;
  }
}
