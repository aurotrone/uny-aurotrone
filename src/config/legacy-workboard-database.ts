import fs from "node:fs";
import path from "node:path";
import { isRecord } from "@aurotrone/normalization-core/record-coerce";
import { readBackupEngine } from "../infra/database-engine/physical-store.js";
import { runSqliteReadOnlyWorkerSync } from "../infra/sqlite-readonly-worker.js";
import { createSubsystemLogger } from "../logging/subsystem.js";
import { resolveConfigEnvVars } from "./env-substitution.js";
import { applyMergePatch } from "./merge-patch.js";
import { resolveStateDir } from "./state-dir.js";
import type { ConfigFileSnapshot } from "./types.js";
import type { AurotroneConfig } from "./types.aurotrone.js";

const log = createSubsystemLogger("config");

export function projectLegacyWorkboardWrite(
  snapshot: Pick<ConfigFileSnapshot, "authoredConfig" | "sourceConfig" | "parsed">,
  next: AurotroneConfig,
  env: NodeJS.ProcessEnv,
): unknown {
  const authored = snapshot.authoredConfig ?? snapshot.sourceConfig;
  if (normalizeLegacyWorkboardDatabaseConfig(authored, env) === authored) {
    return snapshot.parsed;
  }
  const { engine, families } = next.database ?? {};
  return applyMergePatch(snapshot.parsed, { database: { engine, families } });
}

export function normalizeLegacyWorkboardDatabaseConfig(
  raw: AurotroneConfig,
  env: NodeJS.ProcessEnv,
): AurotroneConfig;
export function normalizeLegacyWorkboardDatabaseConfig(
  raw: unknown,
  env: NodeJS.ProcessEnv,
): unknown;
export function normalizeLegacyWorkboardDatabaseConfig(
  raw: unknown,
  env: NodeJS.ProcessEnv,
): unknown {
  if (!isRecord(raw) || !isRecord(raw.database)) {
    return raw;
  }
  const database = raw.database;
  if (
    resolveConfigEnvVars(database.engine, env) !== "postgres" ||
    database.families !== undefined
  ) {
    return raw;
  }
  const stateDir = resolveStateDir(env);
  const statePath = path.join(stateDir, "state/aurotrone.sqlite");
  const workboardPath = path.join(stateDir, "plugins/workboard/workboard.sqlite");
  if (!fs.existsSync(statePath) || !fs.existsSync(workboardPath)) {
    return raw;
  }
  if (
    !runSqliteReadOnlyWorkerSync(statePath, undefined, "state-sqlite-populated") ||
    readBackupEngine(workboardPath).engine !== "postgres"
  ) {
    return raw;
  }
  log.warn(
    "Preserving the 2026.11.1 Workboard-only PostgreSQL setting: Workboard remains on PostgreSQL; shared state and other families remain on SQLite. The next config write records this explicitly.",
  );
  return {
    ...raw,
    database: { ...database, engine: "sqlite", families: { workboard: { engine: "postgres" } } },
  };
}
