import { createRuntimeProcessEntrypoints } from "./runtime-process-manifest.ts";

export const SQLITE_READONLY_CHILD_ARG = "--aurotrone-sqlite-readonly-child";

export const runtimeProcessEntrypoints = createRuntimeProcessEntrypoints(import.meta.url);
