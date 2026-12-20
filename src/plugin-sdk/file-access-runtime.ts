import { removePathWithinRoot as removePathWithinRootCore } from "../infra/fs-safe-remove.js";
import { statRegularFileSync as inspectRegularFileSync } from "../infra/fs-safe.js";

export function fileExists(filePath: string): boolean {
  try {
    return !inspectRegularFileSync(filePath).missing;
  } catch {
    return false;
  }
}

export {
  canonicalPathFromExistingAncestor,
  readFileWithinRoot,
  readLocalFileFromRoots,
  readRegularFile,
  readRegularFileSync,
  readSecureFile,
  root,
  statRegularFile,
  statRegularFileSync,
  writeFileWithinRoot,
} from "../infra/fs-safe.js";
export {
  assertNoSymlinkParents,
  assertNoSymlinkParentsSync,
  probePathSuffixAliasesSync,
  readFileHandleBounded,
  resolvePathPrefixSync,
  sameFileIdentity,
  tempFile,
} from "@aurotrone/fs-safe/advanced";
export { readFileWindowFully } from "@aurotrone/fs-safe/advanced";
export { inspectPathPermissions } from "@aurotrone/fs-safe/permissions";
export { writeFileWindowFully } from "../infra/file-descriptor.js";
export { describeRootFileOpenFailure, openRootFile } from "../infra/boundary-file-read.js";
export {
  ensureDurableDirectory,
  sha256File,
  syncDirectory,
  type DirectorySyncOutcome,
} from "../infra/directory-durability.js";
export const removePathWithinRoot: (params: {
  rootDir: string;
  relativePath: string;
  recursive?: boolean;
  force?: boolean;
}) => Promise<void> = removePathWithinRootCore;
export { basenameFromMediaSource, safeFileURLToPath } from "@aurotrone/fs-safe/advanced";
export { isPathInside, isPathStrictlyInside } from "../infra/path-guards.js";
export { getFileWatchCapacityCode } from "../infra/fs-watch-errors.js";
export type { Root as ObservationRoot } from "@aurotrone/fs-safe/root";
export {
  watch,
  type WatchEntry,
  type WatchHealth,
  type WatchInvalidation,
  type WatchOptions,
  type WatchScope,
  type WatchSubscription,
} from "@aurotrone/fs-safe/watch";
export {
  resolveFsObservationMode,
  resolveFsObservationIntervalMs,
} from "../infra/fs-observation-mode.js";
export { createFileWatchNotifier } from "../infra/file-watch-notifier.js";
export { admitObservationRoot, observationPrefixKind } from "../infra/fs-observation-root.js";
export {
  readObservationSnapshot,
  ObservationSampleCloseError,
} from "../infra/fs-observation-snapshot.js";
export { resolvePreferredAurotroneTmpDir } from "../infra/tmp-aurotrone-dir.js";
export { readFileRangeAsync } from "../config/sessions/file-range.js";
export { createStagedInputPathMatcher } from "../media/staged-inputs.js";
export {
  createBoundedRemoteFileReader,
  type RemoteWorkspaceFileReader,
} from "../media/remote-workspace-file.js";

export {
  listDirectoryTreeStrict,
  listDirectoryTreeStrictSync,
  DirectoryWalkLimitError,
  type DirectoryWalkEntry,
  type DirectoryWalkOptions,
} from "../infra/directory-walk.js";
