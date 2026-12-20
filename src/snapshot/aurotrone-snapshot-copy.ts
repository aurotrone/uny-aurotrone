import assert from "node:assert/strict";
import path from "node:path";
import { containsAsciiControlCharacter } from "@aurotrone/normalization-core/string-normalization";
import { resolveStateDir } from "../config/paths.js";
import { prepareSessionArchiveSnapshot } from "../config/sessions/session-cold-storage-backup.js";
import { withSessionColdBackupCustody } from "../infra/session-cold-backup-custody.js";
import {
  createVerifiedSqliteSnapshot,
  type SqliteSnapshotValidator,
} from "../infra/sqlite-snapshot.js";
import { assertNotUpdateCapturePath } from "../infra/update-capture-paths.js";
import { isValidAgentId, normalizeAgentId } from "../routing/session-key.js";
import {
  assertAurotroneAgentDatabaseForMaintenance,
  assertAurotroneAgentDatabaseOwner,
} from "../state/aurotrone-agent-db-maintenance.js";
import { assertSupportedAgentSchemaVersion } from "../state/aurotrone-agent-db-schema-read.js";
import {
  assertAurotroneStateDatabaseForMaintenance,
  assertAurotroneStateDatabaseOwner,
} from "../state/aurotrone-state-db-maintenance.js";
import { assertSupportedStateSchemaVersion } from "../state/aurotrone-state-db-schema-version.js";
import {
  sanitizeAurotroneGlobalStateSnapshot,
  sanitizeAurotroneStateLeaseRows,
} from "../state/aurotrone-state-snapshot-sanitizer.js";
import type { SnapshotDatabaseIdentity, SnapshotDatabaseRef } from "./snapshot-provider.js";

export function normalizeSnapshotIdentity(
  identity: SnapshotDatabaseIdentity,
): SnapshotDatabaseIdentity {
  if (identity.role === "global") {
    return identity;
  }
  if (identity.role === "agent") {
    const agentId = normalizeAgentId(identity.agentId);
    if (!isValidAgentId(identity.agentId) || agentId !== identity.agentId) {
      throw new Error(`SQLite snapshot agent id must be canonical: ${identity.agentId}`);
    }
    return { role: "agent", agentId };
  }
  const id = identity.id.trim();
  if (!id || id !== identity.id || id.length > 256 || containsAsciiControlCharacter(id)) {
    throw new Error("SQLite snapshot generic database id is invalid.");
  }
  return { role: "generic", id };
}

export function buildSnapshotValidator(
  identity: SnapshotDatabaseIdentity,
): SqliteSnapshotValidator {
  return (database, pathname) => {
    if (identity.role === "global") {
      const version = assertSupportedStateSchemaVersion(database, pathname);
      const owner = assertAurotroneStateDatabaseOwner(database, { pathname });
      assert(version > 0 && owner.schema_version === version, "Invalid snapshot schema version.");
    } else if (identity.role === "agent") {
      const version = assertSupportedAgentSchemaVersion(database, pathname);
      const owner = assertAurotroneAgentDatabaseOwner(database, {
        pathname,
        agentId: identity.agentId,
      });
      assert(version > 0 && owner.schemaVersion === version, "Invalid snapshot schema version.");
    }
  };
}

export async function createAurotroneSnapshotCopy(params: {
  database: SnapshotDatabaseRef;
  targetPath: string;
}): Promise<{ identity: SnapshotDatabaseIdentity; path: string; userVersion: number }> {
  assertNotUpdateCapturePath(params.database.path, resolveStateDir());
  const identity = normalizeSnapshotIdentity(params.database.identity);
  await using embed = await prepareSessionArchiveSnapshot(
    params.database.path,
    path.dirname(params.targetPath),
  );
  const result = await withSessionColdBackupCustody(() =>
    createVerifiedSqliteSnapshot({
      sourcePath: params.database.path,
      targetPath: params.targetPath,
      requireNonEmptySource: identity.role !== "generic",
      captureSource: embed,
      transform: async (database) => {
        if (identity.role === "global") {
          sanitizeAurotroneGlobalStateSnapshot(database);
        } else if (identity.role === "agent") {
          sanitizeAurotroneStateLeaseRows(database);
        }
        await embed.embed(database);
      },
      validate:
        identity.role === "global"
          ? (database, pathname) =>
              assertAurotroneStateDatabaseForMaintenance(database, { pathname })
          : identity.role === "agent"
            ? (database, pathname) =>
                assertAurotroneAgentDatabaseForMaintenance(database, {
                  pathname,
                  agentId: identity.agentId,
                })
            : undefined,
    }),
  );
  return { identity, ...result };
}
