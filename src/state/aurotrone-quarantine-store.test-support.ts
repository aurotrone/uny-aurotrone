import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import path from "node:path";
import { requireNodeSqlite } from "../infra/node-sqlite.js";
import { revokeSqliteDatabaseAdmissionsForPath } from "../infra/sqlite-database-admission.js";
import {
  serializeSqliteFileGeneration,
  type SqliteFileGeneration,
} from "../infra/sqlite-file-generation.js";
import type { AurotroneDatabaseKind } from "./aurotrone-quarantine-error.js";
import { ensureAurotroneQuarantineStore } from "./aurotrone-quarantine-store.js";
import { resolveQuarantineStorePath } from "./aurotrone-state-db.paths.js";

export function seedAurotroneDatabaseQuarantine(options: {
  env?: NodeJS.ProcessEnv;
  generation?: SqliteFileGeneration;
  kind: AurotroneDatabaseKind;
  path: string;
  reason: string;
}): void {
  const env = options.env ?? process.env;
  ensureAurotroneQuarantineStore(env);
  const storePath = resolveQuarantineStorePath(env);
  const { DatabaseSync } = requireNodeSqlite();
  const database = new DatabaseSync(storePath);
  try {
    database
      .prepare(`INSERT OR REPLACE INTO quarantined_databases
        (path, kind, reason, quarantined_at, verified_generation) VALUES (?, ?, ?, ?, ?)`)
      .run(
        path.resolve(options.path),
        options.kind,
        options.reason,
        Date.now(),
        options.generation ? serializeSqliteFileGeneration(options.generation) : null,
      );
  } finally {
    database.close();
  }
  revokeSqliteDatabaseAdmissionsForPath(storePath);
  revokeSqliteDatabaseAdmissionsForPath(options.path);
}

export function readPersistedQuarantineRow(pathname: string, options: { env: NodeJS.ProcessEnv }) {
  const stateDir = options.env.AUROTRONE_STATE_DIR;
  assert(typeof stateDir === "string" && path.isAbsolute(stateDir));
  const storePath = path.join(stateDir, "state", "aurotrone-quarantine.sqlite");
  if (!existsSync(storePath)) {
    return undefined;
  }
  const { DatabaseSync } = requireNodeSqlite();
  const database = new DatabaseSync(storePath, { readOnly: true });
  try {
    const row = database
      .prepare(
        "SELECT kind, reason, quarantined_at AS quarantinedAt FROM quarantined_databases WHERE path = ?",
      )
      .get(path.resolve(pathname));
    if (!row) {
      return undefined;
    }
    assert(row.kind === "agent" || row.kind === "state");
    assert(typeof row.reason === "string");
    assert(typeof row.quarantinedAt === "number");
    return { kind: row.kind, reason: row.reason, quarantinedAt: row.quarantinedAt };
  } finally {
    database.close();
  }
}
