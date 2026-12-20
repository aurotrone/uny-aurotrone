import { createPluginRuntimeProcessEntrypoint } from "aurotrone/plugin-sdk/process-runtime";

export const codexStdioWorkerEntrypoint = createPluginRuntimeProcessEntrypoint(
  "codexStdio",
  import.meta.url,
);
