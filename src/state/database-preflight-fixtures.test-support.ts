import fs from "node:fs";
import nodePath from "node:path";
import { expect, vi } from "vitest";
import type { AurotroneConfig } from "../config/types.aurotrone.js";
import { requireNodeSqlite } from "../infra/node-sqlite.js";
import * as snapshots from "../infra/sqlite-snapshot-source.js";
import { AUROTRONE_AGENT_SCHEMA_VERSION as agent } from "./aurotrone-agent-db-contract.js";
import * as agentDb from "./aurotrone-agent-db.js";
import { resolveAurotroneAgentSqlitePath } from "./aurotrone-agent-db.paths.js";
import {
  assertAurotroneDatabasesReady as assertReady,
  preflightAurotroneDatabaseSchemas as inspectSchemas,
} from "./aurotrone-database-preflight.js";
import { AUROTRONE_STATE_SCHEMA_VERSION as state } from "./aurotrone-state-db-contract.js";
import * as stateDb from "./aurotrone-state-db.js";
import { resolveAurotroneStateSqlitePath } from "./aurotrone-state-db.paths.js";

type ReadinessOptions = Parameters<typeof assertReady>[0];
type InspectionOptions = Parameters<typeof inspectSchemas>;

export function databaseFixture(dir: string, extraEnv?: NodeJS.ProcessEnv) {
  const env = { ...extraEnv, AUROTRONE_STATE_DIR: dir };
  return {
    dir,
    env,
    statePath: resolveAurotroneStateSqlitePath(env),
    agentPath: (agentId = "main") => resolveAurotroneAgentSqlitePath({ agentId, env }),
    state: () => stateDb.openAurotroneStateDatabase({ env }),
    agent: (agentId = "main", pathname?: string) =>
      agentDb.openAurotroneAgentDatabase({ agentId, path: pathname, env }),
    close: closeDatabases,
    doctor: (targets: readonly { agentId: string; path: string }[] = [], config?: AurotroneConfig) =>
      assertReady({ env, config, operation: "doctor", configuredAgentDatabaseTargets: targets }),
    ready: (
      config?: AurotroneConfig,
      operation: "gateway-startup" | "gateway-restart" = "gateway-startup",
      callbacks: Pick<ReadinessOptions, "onAgentInspection" | "onRegisteredAgentDatabases"> = {},
    ) =>
      operation === "gateway-startup"
        ? assertReady({ env, config: config ?? {}, operation, ...callbacks })
        : assertReady({ env, config, operation, ...callbacks }),
    inspect: (options: Omit<InspectionOptions[0], "env"> = {}, purpose?: InspectionOptions[1]) =>
      inspectSchemas({ env, ...options }, purpose),
  };
}

export const supportedVersions = { state, agent };
export const compatible = { incompatible: [], indeterminate: [] };

export const versionRow = (
  kind: "state" | "agent",
  path: string,
  foundVersion: number,
  supportedVersion?: number,
) => ({
  kind,
  path,
  foundVersion,
  ...(supportedVersion === undefined ? {} : { supportedVersion }),
});

export function failureRow(kind: "state" | "agent", path: string, reason: unknown) {
  return { kind, path, reason };
}

export const agentConfig = (ids: string[], systemAgent: string): AurotroneConfig => ({
  agents: {
    entries: Object.fromEntries(ids.map((id) => [id, {}])),
    defaults: { systemAgent: { agentId: systemAgent } },
  },
});

export const expectFiles = (paths: string[], exists: boolean) =>
  expect(paths.map((pathname) => fs.existsSync(pathname))).toEqual(paths.map(() => exists));

export function closeDatabases() {
  agentDb.closeAurotroneAgentDatabasesForTest();
  stateDb.closeAurotroneStateDatabaseForTest();
}

export const openRawDatabase = (pathname: string, options: { readOnly?: boolean } = {}) =>
  new (requireNodeSqlite().DatabaseSync)(pathname, options);

export function execSql(pathname: string, sql: string) {
  using database = openRawDatabase(pathname);
  database.exec(sql);
}

export function rejectSnapshot(pathname: string, message: string, normalize = false) {
  const prepare = snapshots.prepareSqliteReadOnlyLocation;
  return vi
    .spyOn(snapshots, "prepareSqliteReadOnlyLocation")
    .mockImplementation((source, options) => {
      if ((normalize ? nodePath.resolve(source) : source) === pathname) {
        throw new Error(message);
      }
      return prepare(source, options);
    });
}
