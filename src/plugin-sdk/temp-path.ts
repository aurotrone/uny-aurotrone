export {
  buildRandomTempFilePath,
  createTempDownloadTarget,
  resolvePreferredAurotroneTmpDir,
  sanitizeTempFileName,
  withTempDownloadPath,
} from "../infra/temp-download.js";
export {
  tempWorkspaceSync,
  type TempWorkspaceOptions,
  type TempWorkspaceSync,
  withTempWorkspaceSync,
} from "@aurotrone/fs-safe/temp";

export {
  tempWorkspace,
  withTempWorkspace,
  type CompatibleTempWorkspace as TempWorkspace,
} from "../infra/fs-safe-compat.js";
