import { createTestEntrypoint } from "../infra/runtime-entrypoint.test-support.ts";

const entrypoint = createTestEntrypoint(import.meta.url, "state");

export const agentDatabaseModuleIdentityEntrypoints = {
  host: entrypoint("aurotrone-agent-db-module-identity-host.test-support"),
  sdk: entrypoint("aurotrone-agent-db-module-identity-sdk.test-support"),
} as const;
