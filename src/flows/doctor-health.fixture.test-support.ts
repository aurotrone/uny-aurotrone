import fs from "node:fs";
import path from "node:path";
import { afterEach, aroundEach, beforeAll, beforeEach, vi } from "vitest";
import { openNodeSqliteDatabase } from "../infra/node-sqlite.js";
import { withSqliteReadOnlyWorkerScope } from "../infra/sqlite-readonly-worker.js";
import {
  closeAurotroneAgentDatabaseByPathAsync,
  openAurotroneAgentDatabase,
  resolveAurotroneAgentSqlitePath,
} from "../state/aurotrone-agent-db.js";
import { removeCanonicalValidationFromHistoricalAgentFixture } from "../state/aurotrone-agent-db.test-support.js";
import { seedAurotroneAgentSchemaV21 } from "../state/aurotrone-agent-schema-v21.test-support.js";
import {
  closeAurotroneStateDatabaseByPathAsync,
  openAurotroneStateDatabase,
} from "../state/aurotrone-state-db.js";
import { resolveAurotroneStateSqlitePath } from "../state/aurotrone-state-db.paths.js";
import { captureFullEnv } from "../test-utils/env.js";
import { withAurotroneTestState } from "../test-utils/aurotrone-test-state.js";
import { mocks } from "./doctor-health.test-support.js";

export function useDoctorHealthFixture(currentAgentIds: readonly string[] = []) {
  let sharedStateTemplate: Buffer;
  let environment: ReturnType<typeof captureFullEnv>;
  const currentAgentTemplates = new Map<string, Buffer>();

  function materializeCurrentAgentDatabases(env: NodeJS.ProcessEnv) {
    for (const [agentId, bytes] of currentAgentTemplates) {
      const databasePath = resolveAurotroneAgentSqlitePath({ agentId, env });
      fs.mkdirSync(path.dirname(databasePath), { recursive: true });
      fs.writeFileSync(databasePath, bytes, { flag: "wx" });
    }
  }

  function materializeSharedStateDatabase(env: NodeJS.ProcessEnv) {
    const databasePath = resolveAurotroneStateSqlitePath(env);
    if (!fs.existsSync(databasePath)) {
      fs.mkdirSync(path.dirname(databasePath), { recursive: true });
      fs.writeFileSync(databasePath, sharedStateTemplate, { flag: "wx" });
    }
  }

  function openHistoricalAgentDatabase(options: {
    agentId: string;
    env: NodeJS.ProcessEnv;
    path?: string;
  }) {
    materializeSharedStateDatabase(options.env);
    openAurotroneStateDatabase({ env: options.env });
    const databasePath = resolveAurotroneAgentSqlitePath(options);
    fs.mkdirSync(path.dirname(databasePath), { recursive: true });
    const db = openNodeSqliteDatabase(databasePath);
    seedAurotroneAgentSchemaV21(db, options.agentId);
    removeCanonicalValidationFromHistoricalAgentFixture(db);
    db.exec(
      "DROP TABLE session_participants; PRAGMA user_version = 17; UPDATE schema_meta SET schema_version = 17;",
    );
    return { db, path: databasePath };
  }

  aroundEach((runTest) => withSqliteReadOnlyWorkerScope(runTest));
  afterEach(() => {
    vi.unstubAllEnvs();
    environment.restore();
  });

  beforeAll(async () => {
    await withAurotroneTestState({ scenario: "minimal" }, async (state) => {
      mocks.runtimeTmpDir.mockReturnValue(state.path("runtime"));
      const database = openAurotroneStateDatabase({ env: state.env });
      await closeAurotroneStateDatabaseByPathAsync(database.path);
      sharedStateTemplate = fs.readFileSync(database.path);
      for (const agentId of currentAgentIds) {
        const agent = openAurotroneAgentDatabase({ agentId, env: state.env });
        await closeAurotroneAgentDatabaseByPathAsync(agent.path, agentId);
        currentAgentTemplates.set(agentId, fs.readFileSync(agent.path));
      }
    });
  });

  beforeEach(() => {
    environment = captureFullEnv();
    vi.stubEnv("AUROTRONE_SERVICE_REPAIR_POLICY", undefined);
    mocks.config.mockReturnValue({});
    mocks.packageRoot.mockReturnValue(undefined);
    mocks.service.mockReset();
    mocks.probePortUsage.mockReset().mockResolvedValue("free");
    mocks.restartedHealthy = true;
    mocks.emulateNativeInstall = true;
    mocks.servicePlatform = undefined;
    mocks.taskDefinitelyStopped.mockReset().mockReturnValue(true);
    mocks.startupFallbackRuntime.mockReset().mockResolvedValue(null);
    mocks.outro.mockClear();
    mocks.lint.mockReset().mockResolvedValue(0);
    mocks.runContributions.mockReset().mockResolvedValue(undefined);
    mocks.writeUpdatePostInstallDoctorResult.mockClear();
  });

  return {
    materializeSharedStateDatabase,
    materializeCurrentAgentDatabases,
    openHistoricalAgentDatabase,
  };
}
