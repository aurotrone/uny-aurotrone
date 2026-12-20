import type { PluginCompatRecord } from "./types.js";

export const SQLITE_RUNTIME_COMPAT_RECORDS = [
  {
    code: "sqlite-runtime-native-access",
    status: "deprecated",
    owner: "sdk",
    deprecated: "2026-10-09",
    warningStarts: "2026-10-09",
    removeAfter: "2026-12-31",
    replacement:
      "Use openAurotroneAgentSqliteWorkerStoreV2 with required live authority and serializable domain commands. Worker backends use sqlite-worker-runtime primitives; explicit readOnly inspection and offline Doctor maintenance retain their native contracts. Native callbacks are not serialized or moved by adding await. Released calls retain their signatures and synchronous transaction ordering through the deprecation period and are removed in the first January 2027 stable release after the final compatibility day, 2026-12-31.",
    docsPath: "/plugins/sdk-migration/how-to-migrate#replace-native-sqlite-runtime-writes",
    surfaces: [
      "aurotrone/plugin-sdk/sqlite-runtime.openNodeSqliteDatabase writable handles",
      "aurotrone/plugin-sdk/sqlite-runtime.openAurotroneAgentSqliteWorkerStore publicationSource.DatabaseSync",
      "aurotrone/plugin-sdk/sqlite-runtime.openAurotroneAgentDatabase",
      "aurotrone/plugin-sdk/sqlite-runtime.borrowAurotroneAgentDatabase",
      "aurotrone/plugin-sdk/sqlite-runtime.withAurotroneAgentDatabaseAsync",
      "aurotrone/plugin-sdk/sqlite-runtime.withAurotroneAgentDatabaseWrite",
      "aurotrone/plugin-sdk/sqlite-runtime.runAurotroneAgentWriteAdmission",
      "aurotrone/plugin-sdk/sqlite-runtime.runSqliteImmediateTransaction",
      "aurotrone/plugin-sdk/sqlite-runtime.runSqliteImmediateTransactionSync",
      "aurotrone/plugin-sdk/sqlite-runtime.executeSqliteQuerySync",
      "aurotrone/plugin-sdk/sqlite-runtime.executeSqliteQueryTakeFirstSync",
      "aurotrone/plugin-sdk/sqlite-runtime.iterateSqliteQuerySync",
      "aurotrone/plugin-sdk/sqlite-runtime.prepareSqliteQuerySync",
      "aurotrone/plugin-sdk/sqlite-runtime.getNodeSqliteKysely",
    ],
    diagnostics: [
      "TypeScript @deprecated annotations and one shared warning per plugin identity and capability family on actual legacy use; unscoped consumers share a bounded SDK warning",
    ],
  },
] as const satisfies readonly PluginCompatRecord[];
