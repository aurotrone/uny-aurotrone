import path from "node:path";
import type { AurotroneRegisteredAgentDatabase } from "../../state/aurotrone-agent-db-contract.js";
import { getDatabaseEngineSelection, withDatabaseEngineSelection } from "./context.js";
import type { DatabasePortProvider } from "./port-descriptor.js";

export const agentPortProvider: DatabasePortProvider = {
  id: "agent",
  minimumPostgresVersion: 16,
  async loadDescriptor(_owner, version) {
    const { loadAgentPortDescriptor } = await import("./agent-port-descriptor.js");
    return loadAgentPortDescriptor(version);
  },
  matchesSqlite: (tables) =>
    ["schema_meta", "session_nodes", "transcript_events"].every((table) => tables.has(table)),
  resolveRoots: resolveAgentPortRoots,
};

export async function resolveAgentPortRoots(
  context: Pick<Parameters<DatabasePortProvider["resolveRoots"]>[0], "config" | "stateDir" | "env">,
  registeredDatabases?: readonly AurotroneRegisteredAgentDatabase[],
): Promise<string[]> {
  const [
    { listAgentIds },
    { resolveSharedMainAuthAgentDir },
    { resolveConfiguredAgentDatabaseTargets },
    { listDefaultAgentDatabasePaths },
    { inspectAurotroneRegisteredAgentDatabases },
    { resolveDatabaseEngineSelection },
  ] = await Promise.all([
    import("../../agents/agent-roster.js"),
    import("../../agents/auth-profiles/shared-main-dir.js"),
    import("../../config/sessions/targets.js"),
    import("../../state/agent-database-path-discovery.js"),
    import("../../state/aurotrone-agent-db-registry-listing.js"),
    import("./config.js"),
  ]);
  const env = { ...context.env, AUROTRONE_STATE_DIR: context.stateDir };
  const registered =
    registeredDatabases ??
    (await withDatabaseEngineSelection(
      getDatabaseEngineSelection() ?? (await resolveDatabaseEngineSelection(context.config, env)),
      () =>
        inspectAurotroneRegisteredAgentDatabases({ env, includeIncompatibleSchemaVersions: true }),
    ));
  return [
    ...new Set([
      path.join(resolveSharedMainAuthAgentDir(env), "aurotrone-agent.sqlite"),
      ...(await listDefaultAgentDatabasePaths(context.stateDir)).map((entry) => entry.path),
      ...resolveConfiguredAgentDatabaseTargets(context.config, {
        env,
        registeredDatabases: registered,
        nativeAgentIds: new Set(listAgentIds(context.config)),
      }).map((entry) => entry.path),
      ...registered.map((entry) => entry.path),
    ]),
  ];
}
