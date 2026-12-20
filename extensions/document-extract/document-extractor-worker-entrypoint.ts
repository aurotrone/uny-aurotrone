import { createPluginRuntimeProcessEntrypoint } from "aurotrone/plugin-sdk/process-runtime";

export const documentExtractorWorkerEntrypoint = createPluginRuntimeProcessEntrypoint(
  "documentExtractor",
  import.meta.url,
);
