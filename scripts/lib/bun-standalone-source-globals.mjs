export function createStandaloneSourceGlobals() {
  return `import type { Dirent, PathLike, Stats } from "node:fs";
import type { createRequire } from "node:module";

type StandaloneImageScope = {
  rootDir: string;
  relativePath: string;
  rootRealPath?: string;
};
type StandaloneImageEntry = {
  ok: true;
  path: string;
  rootRealPath: string;
  exists: true;
};
type StandaloneImageFile = {
  ok: true;
  path: string;
  rootRealPath: string;
  contents: Buffer;
  hash: string;
  signature: { size: number; mtimeMs: number; ctimeMs: number };
};
type StandaloneFileScope = {
  rootPath: string;
  rootRealPath?: string;
} & ({ filePath: string; absolutePath?: string } | { absolutePath: string; filePath?: string });
type StandaloneOperationArtifact = {
  rootDir: string;
  hasSource(source: string): boolean;
  resolve(source: string, rejectHardlinks?: boolean): string;
  prepareModule(filename: string): string[];
  linkHost(hostRoot: string): void;
  dispose(): void;
  disposeAsync(): Promise<void>;
};
type StandaloneNativeRequire = {
  (parent: string, specifier: string): unknown;
  resolve(parent: string, ...args: Parameters<NodeJS.RequireResolve>): string;
};

declare global {
  var __aurotroneStandaloneRootUrl: string;
  var __aurotroneStandaloneUnrenderedModuleUrl: (marker: string) => string;
  var __aurotroneStandaloneExternalModulePath: (pathname: string) => string | undefined;
  var __aurotroneStandaloneExternalModuleResolution: (pathname: string) => { path: string; namespace: string };
  var __aurotroneStandaloneEmbeddedPath: (pathname: string) => string | undefined;
  var __aurotroneStandaloneOriginalPath: (filename: string) => string;
  var __aurotroneStandaloneResolve: (parent: string, specifier: string, from?: string) => string;
  var __aurotroneStandaloneImport: <T>(
    parent: string,
    specifier: string,
    options: ImportCallOptions | undefined,
    original: () => Promise<T>,
  ) => Promise<T>;
  var __aurotroneStandaloneCreateRequire: (
    create: typeof createRequire,
    ...args: Parameters<typeof createRequire>
  ) => ReturnType<typeof createRequire>;
  var __aurotroneStandaloneNativePath: (relative: string) => string;
  var __aurotroneStandaloneNativeResolve: (parent: string, specifier: unknown) => string | undefined;
  var __aurotroneStandaloneNativeResolvePaths: (parent: string, specifier: unknown) => string[] | undefined;
  var __aurotroneStandaloneNativeRequire: StandaloneNativeRequire;

  var __aurotroneStandaloneImageStat: (filename: PathLike, lstat?: boolean) => Stats | undefined;
  var __aurotroneStandaloneImageLstat: (filename: PathLike) => Stats | undefined;
  var __aurotroneStandaloneImageExists: (filename: PathLike) => boolean | undefined;
  var __aurotroneStandaloneImageRealpath: (filename: PathLike) => string | undefined;
  var __aurotroneStandaloneImageDirectory: (directory: string, read: () => Dirent[]) => Dirent[];
  var __aurotroneStandaloneImageCheck: <T extends StandaloneImageScope>(params: T) => StandaloneImageEntry | undefined;
  var __aurotroneStandaloneImageRead: <T extends StandaloneImageScope>(params: T) => StandaloneImageFile | undefined;
  var __aurotroneStandaloneModuleOpen: <T extends StandaloneFileScope>(params: T) => StandaloneImageEntry | undefined;
  var __aurotroneStandaloneHookEntry: <T extends { rootPath: string; absolutePath: string; source: string }>(params: T) => { ok: true; path: string } | undefined;
  var __aurotroneStandaloneSqliteWorkerModule: (sourceUrl: URL) => { modulePath: string; moduleUrl: string } | undefined;
  var __aurotroneStandaloneDoctorHash: (filename: string) => string | undefined;

  var __aurotroneStandaloneLoadPluginModule: (target: string) => { moduleExport: unknown } | undefined;
  var __aurotroneStandaloneCaptureOperationArtifact: (
    capture: (rootDir: string, selected?: string | readonly string[]) => StandaloneOperationArtifact,
    rootDir: string,
    selected?: string | readonly string[],
  ) => StandaloneOperationArtifact;
}
`;
}
