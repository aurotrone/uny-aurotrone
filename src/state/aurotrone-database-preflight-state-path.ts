import { existsSync, realpathSync } from "node:fs";
import nodePath from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { formatErrorMessage } from "../infra/errors.js";
import { openNodeSqliteDatabase, resolveImmutableSqliteFileUri } from "../infra/node-sqlite.js";
import { setSqliteBusyTimeout } from "../infra/sqlite-busy-timeout.js";
import type { SqliteSchemaIssue } from "../infra/sqlite-schema-contract.js";
import {
  createNewerSqliteSchemaVersionError,
  readSqliteUserVersion,
  readSqliteWriterAppVersion,
} from "../infra/sqlite-user-version.js";
import { configureSqliteReadOnlyPragmas } from "../infra/sqlite-wal.js";
import { describeDeferredStateSchemaPublication } from "./aurotrone-database-preflight.messages.js";
import type {
  DeferredStateSchemaPublication,
  AurotroneStateSchemaPreflightResult,
} from "./aurotrone-database-preflight.types.js";
import {
  AUROTRONE_SQLITE_BUSY_TIMEOUT_MS,
  AUROTRONE_STATE_SCHEMA_VERSION,
} from "./aurotrone-state-db-contract.js";
import { assertNoLegacyStateRuntimeRepair } from "./aurotrone-state-db-fast-path.js";
import { readStateSchemaContentVersion } from "./aurotrone-state-db-schema-version.js";
import {
  inspectAurotroneStateOwnershipFromDatabase,
  type AurotroneExternalStateOwnership,
} from "./aurotrone-state-ownership.js";
import { inspectCurrentStateStartupSchema } from "./aurotrone-state-schema-inspection.js";
import { readStateSchemaPublicationBlocker } from "./aurotrone-state-schema-publication.js";

export async function preflightAurotroneStateDatabasePath(
  databasePath: string,
): Promise<AurotroneStateSchemaPreflightResult> {
  const resolvedPath = nodePath.resolve(databasePath);
  const base = {
    schema: "aurotrone.state-schema-preflight.v1",
    databasePath: resolvedPath,
    targetVersion: AUROTRONE_STATE_SCHEMA_VERSION,
  } as const;
  let database: DatabaseSync | undefined;
  let foundVersion: number | null = null;
  let contentVersion: number | undefined;
  let deferredPublication: DeferredStateSchemaPublication | undefined;
  let ownership: AurotroneExternalStateOwnership | null = null;
  const result = (
    status: AurotroneStateSchemaPreflightResult["status"],
    details: { issues?: SqliteSchemaIssue[]; reason?: string; requiresWrite?: boolean } = {},
  ): AurotroneStateSchemaPreflightResult => ({
    ...base,
    foundVersion,
    ...(contentVersion !== undefined && contentVersion !== foundVersion ? { contentVersion } : {}),
    ...(deferredPublication ? { deferredPublication } : {}),
    ownership,
    issues: details.issues ?? [],
    status,
    requiresWrite: details.requiresWrite ?? false,
    ...(details.reason ? { reason: details.reason } : {}),
  });
  try {
    const inspectionPath = realpathSync.native(resolvedPath);
    const sidecars = ["-wal", "-shm", "-journal"].filter((suffix) =>
      existsSync(`${inspectionPath}${suffix}`),
    );
    if (sidecars.length > 0) {
      throw new Error(
        `SQLite preflight requires a consolidated snapshot with no sidecars; found ${sidecars.join(", ")}. Create a WAL-aware online backup and preflight the resulting standalone file.`,
      );
    }
    database = openNodeSqliteDatabase(resolveImmutableSqliteFileUri(inspectionPath), {
      readOnly: true,
    });
    setSqliteBusyTimeout(database, AUROTRONE_SQLITE_BUSY_TIMEOUT_MS);
    configureSqliteReadOnlyPragmas(database);
    foundVersion = readSqliteUserVersion(database);
    if (!Number.isSafeInteger(foundVersion) || foundVersion < 0) {
      throw new Error(
        `Aurotrone state database ${resolvedPath} has invalid schema version metadata.`,
      );
    }
    contentVersion =
      foundVersion > AUROTRONE_STATE_SCHEMA_VERSION
        ? foundVersion
        : readStateSchemaContentVersion(database);
    if (contentVersion > AUROTRONE_STATE_SCHEMA_VERSION) {
      try {
        ownership = inspectAurotroneStateOwnershipFromDatabase(database, resolvedPath);
      } catch {}
      return result("incompatible", {
        reason: createNewerSqliteSchemaVersionError(
          "Aurotrone state database",
          resolvedPath,
          contentVersion,
          AUROTRONE_STATE_SCHEMA_VERSION,
          readSqliteWriterAppVersion(database),
        ).message,
      });
    }
    ownership = inspectAurotroneStateOwnershipFromDatabase(database, resolvedPath);
    if (readStateSchemaContentVersion(database) < AUROTRONE_STATE_SCHEMA_VERSION) {
      return result("migration-required", { requiresWrite: true });
    }
    if (foundVersion < contentVersion) {
      deferredPublication = describeDeferredStateSchemaPublication(
        readStateSchemaPublicationBlocker(database),
        resolvedPath,
        foundVersion,
        contentVersion,
      );
    }
    const { blockingIssues, startupRepairableIssues } = inspectCurrentStateStartupSchema(
      database,
      resolvedPath,
      foundVersion,
    );
    if (blockingIssues.length > 0) {
      return result("incompatible", { issues: blockingIssues });
    }
    assertNoLegacyStateRuntimeRepair(database, resolvedPath);
    return result(startupRepairableIssues.length > 0 ? "startup-repairable" : "exact", {
      issues: startupRepairableIssues,
      requiresWrite: startupRepairableIssues.length > 0,
    });
  } catch (error) {
    return result("indeterminate", { reason: formatErrorMessage(error) });
  } finally {
    database?.close();
  }
}
