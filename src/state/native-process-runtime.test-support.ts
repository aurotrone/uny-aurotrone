import { createTestEntrypoint } from "../infra/runtime-entrypoint.test-support.ts";

const entrypoint = createTestEntrypoint(import.meta.url, "state");

export const stateNativeProcessEntrypoints = {
  localOnboarding: entrypoint("local-onboarding-state.test-support"),
  agentDatabaseCrash: entrypoint("aurotrone-agent-db-crash.test-support"),
  canonicalReceipt: entrypoint("aurotrone-agent-canonical-validation-receipt.test-support"),
  agentDatabase: entrypoint("aurotrone-agent-db"),
  stateDatabase: entrypoint("aurotrone-state-db"),
  postgresStateDatabase: entrypoint("aurotrone-state-db.postgres.test-support"),
  maintenanceScope: entrypoint("aurotrone-state-db-async-lifecycle"),
  stateDatabaseCache: entrypoint("aurotrone-state-db-cache"),
  stateLease: entrypoint("aurotrone-state-lease"),
  loggingState: entrypoint("../logging/state", "logging/state.js"),
  gatewayStateOwner: entrypoint("../infra/gateway-state-owner", "infra/gateway-state-owner.js"),
  sqliteReadOnlyLocation: entrypoint(
    "../infra/sqlite-readonly-location",
    "infra/sqlite-readonly-location.js",
  ),
  nodeSqlite: entrypoint("../infra/node-sqlite", "infra/node-sqlite.js"),
} as const;
