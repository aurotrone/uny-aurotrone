import { safeParseJsonRecord } from "@aurotrone/normalization-core";
import { normalizeStoreSessionKey } from "../../config/sessions/store-entry.js";
import type {
  AcpSessionRuntimeOptions,
  SessionAcpIdentity,
  SessionAcpMeta,
} from "../../config/sessions/types.js";
import type { AurotroneConfig } from "../../config/types.aurotrone.js";
import { parseAgentSessionKey } from "../../routing/session-key.js";
import {
  executeExistingAurotroneStateRead,
  getActiveAurotroneStateDatabaseReadSnapshot,
  withExistingAurotroneStateDatabaseReadOnly,
} from "../../state/aurotrone-state-db-readonly.js";
import { resolveAurotroneStateSqlitePath } from "../../state/aurotrone-state-db.paths.js";
import { captureAurotroneStateReadWorkerContext } from "../../state/aurotrone-state-worker-context.js";
import {
  buildAcpDatabaseSessionKey,
  readPublishedAcpSessionRows,
  resolveReadableAcpSessionRow,
  selectAcpSessionRowForStoreEntry,
} from "./session-meta-keys.js";
import type { AcpSessionEntryBinding, AcpSessionRow } from "./session-meta-read.types.js";

export async function readAcpSessionMetaForEntries(
  params: {
    entries: readonly {
      sessionKey: string;
      agentId?: string;
      entry: AcpSessionEntryBinding | undefined;
    }[];
    cfg?: AurotroneConfig;
    env?: NodeJS.ProcessEnv;
    databasePath?: string;
  },
  options: { current?: true; signal?: AbortSignal } = {},
): Promise<Array<SessionAcpMeta | null>> {
  if (params.entries.length === 0) {
    return [];
  }
  const entries = params.entries.map((item) => ({
    keys: [
      buildAcpDatabaseSessionKey(
        normalizeStoreSessionKey(item.sessionKey),
        item.agentId ?? parseAgentSessionKey(item.sessionKey)?.agentId,
      ),
    ],
    entry: item.entry
      ? {
          lifecycleRevision: item.entry.lifecycleRevision,
          sessionId: item.entry.sessionId,
          sessionStartedAt: item.entry.sessionStartedAt,
        }
      : undefined,
  }));
  const database = {
    env: params.env,
    path: params.databasePath ?? resolveAurotroneStateSqlitePath(params.env),
  };
  const context =
    options.current || !getActiveAurotroneStateDatabaseReadSnapshot(database)
      ? captureAurotroneStateReadWorkerContext(database)
      : undefined;
  if (context) {
    const published = readPublishedAcpSessionRows(database.path, entries);
    if (published) {
      options.signal?.throwIfAborted();
      context.maintenanceScope?.assertAdmission();
      context.admission.assertCurrent();
      return published.map((row) => (row ? rowToAcpSessionMeta(row) : null));
    }
  }
  const result = await executeExistingAurotroneStateRead(
    database,
    {
      type: "acpSessions.metadata",
      entries,
    },
    { ...options, context },
  );
  if (result === undefined) {
    return entries.map(() => null);
  }
  return result.rows.map((row) => (row ? rowToAcpSessionMeta(row) : null));
}

export async function readAcpSessionMetaForEntryAsync(params: {
  sessionKey: string;
  agentId?: string;
  cfg?: AurotroneConfig;
  entry: AcpSessionEntryBinding | undefined;
  env?: NodeJS.ProcessEnv;
  databasePath?: string;
}): Promise<SessionAcpMeta | undefined> {
  if (!params.sessionKey.trim()) {
    return undefined;
  }
  const [metadata] = await readAcpSessionMetaForEntries({ ...params, entries: [params] });
  return metadata ?? undefined;
}

export function rowToAcpSessionMeta(
  row: Omit<AcpSessionRow, "resume_agent_session_id" | "resume_acpx_session_id">,
): SessionAcpMeta {
  // SAFETY: These JSON columns are written from the typed ACP metadata by its storage owner.
  const identity = safeParseJsonRecord(row.identity_json ?? "") as SessionAcpIdentity | undefined;
  // SAFETY: Runtime options share the same typed persisted metadata contract.
  const runtimeOptions = safeParseJsonRecord(row.runtime_options_json ?? "") as
    | AcpSessionRuntimeOptions
    | undefined;
  return {
    backend: row.backend,
    agent: row.agent,
    runtimeSessionName: row.runtime_session_name,
    ...(identity ? { identity } : {}),
    mode: row.mode === "oneshot" ? "oneshot" : "persistent",
    ...(runtimeOptions ? { runtimeOptions } : {}),
    ...(row.cwd != null ? { cwd: row.cwd } : {}),
    state: row.state === "running" || row.state === "error" ? row.state : "idle",
    lastActivityAt: row.last_activity_at,
    ...(row.last_error != null ? { lastError: row.last_error } : {}),
  };
}

export function readAcpSessionMetaForEntry(
  params: Parameters<typeof readAcpSessionMetaForEntryAsync>[0],
): SessionAcpMeta | undefined {
  const sessionKey = params.sessionKey.trim();
  if (!sessionKey) {
    return undefined;
  }
  const row = withExistingAurotroneStateDatabaseReadOnly(
    ({ db }) =>
      resolveReadableAcpSessionRow({
        row: selectAcpSessionRowForStoreEntry(db, sessionKey, params.agentId, params.entry),
        entry: params.entry,
      }),
    { env: params.env, path: params.databasePath },
  );
  if (!row) {
    return undefined;
  }
  return rowToAcpSessionMeta(row);
}
