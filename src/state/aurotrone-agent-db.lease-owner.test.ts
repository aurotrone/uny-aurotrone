import fs from "node:fs";
import path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createTempDirTracker, useAutoCleanupTempDirTracker } from "../../test/helpers/temp-dir.js";
import * as databaseProcessRole from "../infra/database-engine/admission-scope.js";
import { acquireGatewayLock } from "../infra/gateway-lock.js";
import * as nodeSqlite from "../infra/node-sqlite.js";
import {
  readSqliteDatabaseWriteRevision,
  revokeSqliteDatabaseAdmissionsForPath,
} from "../infra/sqlite-database-admission.js";
import { SQLITE_IDLE_HANDLE_TTL_MS } from "../infra/sqlite-handle-lifecycle.js";
import * as sqliteSnapshots from "../infra/sqlite-snapshot-source.js";
import { observeSqliteWalPeriodicWork } from "../infra/sqlite-wal-scheduler.test-support.js";
import { createDeferredCore } from "../shared/deferred.js";
import { withLiveStateReads } from "./artifact-preserving-state-reads.js";
import {
  agentDatabaseBorrowers,
  getAurotroneAgentDatabaseIfOpen,
} from "./aurotrone-agent-db-borrower.js";
import {
  assertNoAurotroneAgentDatabaseLeasesReadOnly,
  readActiveAurotroneAgentDatabaseLeasesReadOnly,
} from "./aurotrone-agent-db-lease-inspection.js";
import { readAgentDatabaseLeases } from "./aurotrone-agent-db-lease-rows.js";
import * as agentLeases from "./aurotrone-agent-db-lease.js";
import { recordAurotroneAgentDatabaseOpenFailure } from "./aurotrone-agent-db-lifecycle.js";
import { retainAurotroneAgentDatabaseReadOnly } from "./aurotrone-agent-db-readonly.js";
import { getAurotroneAgentDatabaseValidation } from "./aurotrone-agent-db-validation-cache.js";
import {
  borrowAurotroneAgentDatabase,
  clearAurotroneAgentDatabaseOpenFailure,
  closeAurotroneAgentDatabaseByPath,
  closeAurotroneAgentDatabasesAsync,
  closeAurotroneAgentDatabasesForTest,
  listAurotroneRegisteredAgentDatabases,
  openAurotroneAgentDatabase,
  settleAurotroneAgentDatabaseWorkerClose,
  withAurotroneAgentDatabaseAdmission,
  withAurotroneAgentDatabaseAsync,
  runAurotroneAgentWriteTransaction,
  type AurotroneAgentDatabaseWriteAdmission,
} from "./aurotrone-agent-db.js";
import {
  closeAurotroneStateDatabaseForTest,
  openAurotroneStateDatabase,
} from "./aurotrone-state-db.js";
import { claimAurotroneStateOwnership } from "./aurotrone-state-ownership-operations.js";

describe("agent database lease acquisition owner", () => {
  const tempDirs = createTempDirTracker();
  const admitted: AurotroneAgentDatabaseWriteAdmission = async (run) => run(() => {});

  afterEach(() => {
    vi.restoreAllMocks();
    closeAurotroneAgentDatabasesForTest();
    closeAurotroneStateDatabaseForTest();
    vi.unstubAllEnvs();
    tempDirs.cleanup();
  });

  function createOwner() {
    const stateDir = tempDirs.make("agent-lease-owner-");
    const nextStateDir = tempDirs.make("agent-lease-next-");
    const env: NodeJS.ProcessEnv = { AUROTRONE_STATE_DIR: stateDir };
    const state = openAurotroneStateDatabase({ env });
    const leases = () => state.db.prepare("SELECT lease_id FROM agent_database_leases").all();
    return { stateDir, nextStateDir, env, leases };
  }

  it.each([
    { cached: true, live: false },
    { cached: false, live: false },
    { cached: false, live: true },
  ])(
    "observes live leases before maintenance (cached: $cached, live: $live)",
    async ({ cached, live }) => {
      const { env } = createOwner();
      const agent = openAurotroneAgentDatabase({ agentId: "main", env });
      if (!cached) {
        closeAurotroneStateDatabaseForTest();
      }
      const snapshot = vi.spyOn(sqliteSnapshots, "prepareSqliteReadOnlyLocation");
      const inspect = async () => {
        expect(await readActiveAurotroneAgentDatabaseLeasesReadOnly({ env })).toEqual([
          expect.objectContaining({ agent_id: "main", path: agent.path, owner_pid: process.pid }),
        ]);
        await expect(assertNoAurotroneAgentDatabaseLeasesReadOnly({ env })).rejects.toThrow(
          "database is still open in process",
        );

        expect(closeAurotroneAgentDatabaseByPath(agent.path)).toBe(true);
        if (!cached) {
          closeAurotroneStateDatabaseForTest();
        }
        expect(await readActiveAurotroneAgentDatabaseLeasesReadOnly({ env })).toEqual([]);
        await expect(assertNoAurotroneAgentDatabaseLeasesReadOnly({ env })).resolves.toBeUndefined();
      };
      if (live) {
        await withLiveStateReads(inspect);
        expect(snapshot).not.toHaveBeenCalled();
      } else {
        await inspect();
        if (!cached) {
          expect(snapshot).toHaveBeenCalled();
        }
      }
    },
  );

  it("rejects initial authority denial without creating a database or changing its directory", async () => {
    const owner = createOwner();
    const directory = path.join(owner.stateDir, "custom");
    fs.mkdirSync(directory);
    fs.chmodSync(directory, 0o750);
    const mode = fs.statSync(directory).mode;
    const options = {
      agentId: "worker",
      env: owner.env,
      path: path.join(directory, "agent.sqlite"),
    };
    const denied = new Error("synthetic write authority revoked");
    const operation = vi.fn();

    await expect(
      withAurotroneAgentDatabaseAdmission(
        options,
        async (run) =>
          run(() => {
            throw denied;
          }),
        operation,
      ),
    ).rejects.toBe(denied);

    expect(operation).not.toHaveBeenCalled();
    expect(fs.readdirSync(directory)).toEqual([]);
    expect(fs.statSync(directory).mode).toBe(mode);
    expect(owner.leases()).toEqual([]);
    expect(getAurotroneAgentDatabaseIfOpen(options)).toBeUndefined();
    await expect(
      withAurotroneAgentDatabaseAdmission(options, admitted, (database) => database.agentId),
    ).resolves.toBe(options.agentId);
  });

  it("resets a recreated fixture root without retiring another root", () => {
    const now = vi.spyOn(Date, "now").mockReturnValue(1_000);
    const owner = createOwner();
    const env = owner.env;
    const otherEnv = { AUROTRONE_STATE_DIR: owner.nextStateDir };
    const closed = openAurotroneAgentDatabase({ agentId: "closed", env });
    closeAurotroneAgentDatabaseByPath(closed.path);
    const active = openAurotroneAgentDatabase({ agentId: "active", env });
    const other = openAurotroneAgentDatabase({ agentId: "other", env: otherEnv });
    const failedPath = path.join(owner.stateDir, "failed.sqlite");
    const otherFailedPath = path.join(owner.nextStateDir, "failed.sqlite");
    const failure = new Error("fixture open failure");
    recordAurotroneAgentDatabaseOpenFailure(failedPath, failure);
    recordAurotroneAgentDatabaseOpenFailure(otherFailedPath, failure);

    closeAurotroneAgentDatabasesForTest(owner.stateDir);

    expect(active.db.isOpen).toBe(false);
    expect(owner.leases()).toEqual([]);
    expect(other.db.isOpen).toBe(true);
    expect(openAurotroneAgentDatabase({ agentId: "other", env: otherEnv })).toBe(other);
    expect(() =>
      openAurotroneAgentDatabase({ agentId: "failed", env: otherEnv, path: otherFailedPath }),
    ).toThrow(failure);
    expect(openAurotroneAgentDatabase({ agentId: "failed", env, path: failedPath }).db.isOpen).toBe(
      true,
    );

    now.mockReturnValue(2_000);
    revokeSqliteDatabaseAdmissionsForPath(closed.path);
    openAurotroneAgentDatabase({ agentId: closed.agentId, env });
    expect(
      listAurotroneRegisteredAgentDatabases({ env }).find((entry) => entry.path === closed.path),
    ).toMatchObject({ lastSeenAt: 2_000 });
  });

  it.each([
    { kind: "ambient environment", ambient: true, external: false, worker: false },
    { kind: "removed external supervision marker", ambient: false, external: true, worker: false },
    {
      kind: "Worker settlement after environment mutation",
      ambient: false,
      external: false,
      worker: true,
    },
  ])("releases the original lease with $kind", async ({ ambient, external, worker }) => {
    const owner = createOwner();
    if (external) {
      owner.env.AUROTRONE_SUPERVISOR_MODE = "external";
      claimAurotroneStateOwnership("fixture-supervisor", { env: owner.env });
    }
    vi.stubEnv("AUROTRONE_STATE_DIR", owner.stateDir);
    vi.stubEnv("AUROTRONE_AGENT_DIR", undefined);
    const database = openAurotroneAgentDatabase({
      agentId: "main",
      ...(ambient ? {} : { env: owner.env }),
    });
    expect(owner.leases()).toHaveLength(1);
    try {
      if (external) {
        delete owner.env.AUROTRONE_SUPERVISOR_MODE;
      } else {
        owner.env.AUROTRONE_STATE_DIR = owner.nextStateDir;
        vi.stubEnv("AUROTRONE_STATE_DIR", owner.nextStateDir);
      }
      expect(fs.readdirSync(owner.nextStateDir)).toEqual([]);
      if (worker) {
        expect(await settleAurotroneAgentDatabaseWorkerClose(database.path)).toEqual({
          errors: [],
          settled: true,
        });
      } else if (ambient) {
        closeAurotroneAgentDatabasesForTest();
      } else {
        expect(closeAurotroneAgentDatabaseByPath(database.path)).toBe(true);
      }
      expect(database.db.isOpen).toBe(false);
      expect(owner.leases()).toEqual([]);
      expect(fs.readdirSync(owner.nextStateDir)).toEqual([]);
    } finally {
      owner.env.AUROTRONE_STATE_DIR = owner.stateDir;
      if (external) {
        owner.env.AUROTRONE_SUPERVISOR_MODE = "external";
      }
      vi.stubEnv("AUROTRONE_STATE_DIR", owner.stateDir);
    }
  });

  it.each(["database handle close", "lease release"] as const)(
    "identifies a pending %s before worker cleanup can settle",
    async (stage) => {
      const owner = createOwner();
      const database = openAurotroneAgentDatabase({ agentId: "main", env: owner.env });
      const failure =
        stage === "database handle close"
          ? vi.spyOn(database.db, "close")
          : vi.spyOn(agentLeases, "releaseAurotroneAgentDatabaseLease");
      failure.mockImplementation(() => {
        throw new Error("synthetic cleanup failure");
      });
      try {
        const outcome = await settleAurotroneAgentDatabaseWorkerClose(database.path);
        expect(database.db.isOpen).toBe(stage === "database handle close");
        expect(owner.leases()).toHaveLength(1);
        expect(outcome).toMatchObject({ settled: false, pending: stage });
      } finally {
        failure.mockRestore();
        await settleAurotroneAgentDatabaseWorkerClose(database.path);
      }
      expect(database.db.isOpen).toBe(false);
      expect(owner.leases()).toHaveLength(0);
    },
  );

  it("releases a retained failed-open handle in its original store", () => {
    const owner = createOwner();
    const database = openAurotroneAgentDatabase({ agentId: "main", env: owner.env });
    expect(closeAurotroneAgentDatabaseByPath(database.path)).toBe(true);
    const nativeOpen = nodeSqlite.openNodeSqliteDatabase;
    const open = vi
      .spyOn(nodeSqlite, "openNodeSqliteDatabase")
      .mockImplementation((location, options) => {
        const connection = nativeOpen(location, options);
        if (location === database.path) {
          open.mockRestore();
          vi.spyOn(connection, "close").mockImplementationOnce(() => {
            owner.env.AUROTRONE_STATE_DIR = owner.nextStateDir;
            throw new Error("fixture close failure");
          });
        }
        return connection;
      });
    try {
      expect(() =>
        openAurotroneAgentDatabase({ agentId: "other", env: owner.env, path: database.path }),
      ).toThrow("fixture close failure");
      open.mockRestore();
      expect(owner.leases()).toHaveLength(1);
      expect(closeAurotroneAgentDatabaseByPath(database.path)).toBe(true);
      expect(owner.leases()).toEqual([]);
      expect(fs.readdirSync(owner.nextStateDir)).toEqual([]);
    } finally {
      open.mockRestore();
      owner.env.AUROTRONE_STATE_DIR = owner.stateDir;
    }
  });
});

describe("aurotrone agent database handle cache", () => {
  const tempDirs = useAutoCleanupTempDirTracker(afterAll);
  let env: NodeJS.ProcessEnv;

  beforeAll(() => {
    env = { AUROTRONE_STATE_DIR: fs.realpathSync(tempDirs.make("aurotrone-agent-db-cache-")) };
  });

  beforeEach(() => {
    closeAurotroneAgentDatabasesForTest();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  });

  afterEach(async () => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    await closeAurotroneAgentDatabasesAsync();
    closeAurotroneStateDatabaseForTest();
  });

  it("does not count periodic WAL maintenance as database activity", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
    const database = openAurotroneAgentDatabase({ agentId: "idle-maintenance", env });
    await vi.advanceTimersByTimeAsync(SQLITE_IDLE_HANDLE_TTL_MS);
    expect(database.db.isOpen).toBe(false);
  });

  it.each([false, true])(
    "defers idle eviction and settles worker close after sidecar inspection (replaced: %s)",
    async (replaced) => {
      vi.useRealTimers();
      openAurotroneStateDatabase({ env });
      const platform = vi.spyOn(process, "platform", "get").mockReturnValue("linux");
      const scheduled = observeSqliteWalPeriodicWork();
      const timeout = globalThis.setTimeout;
      let evict: (() => void) | undefined;
      const timer = vi
        .spyOn(globalThis, "setTimeout")
        .mockImplementation((callback, delay, ...args) => {
          if (delay === SQLITE_IDLE_HANDLE_TTL_MS) {
            evict = () => callback(...args);
          }
          return timeout(callback, delay, ...args);
        });
      const database = openAurotroneAgentDatabase({ agentId: "idle-inspection", env });
      platform.mockRestore();
      timer.mockRestore();
      scheduled.restore();
      expect(evict).toBeDefined();
      const validation = getAurotroneAgentDatabaseValidation(database)!;
      const revision = readSqliteDatabaseWriteRevision(database.db);
      expect(revision).toBeDefined();
      const inspecting = createDeferredCore();
      const inspected = createDeferredCore<fs.BigIntStats>();
      const directoryFs: { readdir(pathname: fs.PathLike): Promise<string[]> } = fs.promises;
      const directory = vi.spyOn(directoryFs, "readdir").mockResolvedValue(["42"]);
      const link = vi.spyOn(fs.promises, "readlink").mockResolvedValue(`${database.path}-wal`);
      const descriptor = vi.spyOn(fs, "fstat").mockImplementation((_fd, _options, callback) => {
        if (!database.db.isOpen) {
          callback(Object.assign(new Error("closed"), { code: "EBADF" }), {} as fs.BigIntStats);
        } else {
          callback(null, { dev: 10n, ino: 20n, nlink: 1n } as fs.BigIntStats);
        }
      });
      const stat = fs.promises.stat;
      const pathname = vi.spyOn(fs.promises, "stat").mockImplementation(async (...args) => {
        if (args[0] !== `${database.path}-wal`) {
          return stat(...args);
        }
        inspecting.resolve();
        return inspected.promise;
      });
      if (replaced) {
        vi.spyOn(fs, "writeSync").mockReturnValue(1);
      }
      const terminate = process.kill.bind(process);
      const kill = vi.spyOn(process, "kill").mockImplementation((pid, signal) => {
        if (pid !== process.pid || signal !== "SIGKILL") {
          return terminate(pid, signal);
        }
        expect(database.db.isOpen).toBe(true);
        expect(readAgentDatabaseLeases(openAurotroneStateDatabase({ env }).db)).toHaveLength(1);
        expect(readSqliteDatabaseWriteRevision(database.db)).toBe(revision);
        return true;
      });
      vi.spyOn(process, "abort").mockImplementation(() => {
        throw new Error("process abort intercepted");
      });
      const running = scheduled.periodic();
      await inspecting.promise;
      const closing = replaced ? undefined : settleAurotroneAgentDatabaseWorkerClose(database.path);
      try {
        evict?.();
        expect(database.db.isOpen).toBe(true);
        expect(await readActiveAurotroneAgentDatabaseLeasesReadOnly({ env })).toHaveLength(1);
        expect(readSqliteDatabaseWriteRevision(database.db)).toBe(revision);
      } finally {
        if (!replaced) {
          directory.mockRestore();
          link.mockRestore();
          descriptor.mockRestore();
          pathname.mockRestore();
        }
        inspected.resolve({ dev: 10n, ino: replaced ? 21n : 20n } as fs.BigIntStats);
        await running;
      }
      if (replaced) {
        expect(kill).toHaveBeenCalledWith(process.pid, "SIGKILL");
      } else {
        expect(await closing).toEqual({ errors: [], settled: true });
        expect(Atomics.load(new Int32Array(validation.valid), 0)).toBe(1);
        expect(kill).not.toHaveBeenCalledWith(process.pid, "SIGKILL");
        expect(database.db.isOpen).toBe(false);
        expect(await readActiveAurotroneAgentDatabaseLeasesReadOnly({ env })).toEqual([]);
      }
    },
  );

  it("retains concurrent admissions through the transaction's borrower handoff", async () => {
    const entered = createDeferredCore();
    const proceed = createDeferredCore();
    const transferred: ReturnType<typeof borrowAurotroneAgentDatabase>[] = [];
    let operations = 0;
    const admitted = ["adoption-first", "adoption-second"].map((agentId) => {
      const options = { agentId, env };
      return withAurotroneAgentDatabaseAsync(options, async (database) => {
        if (++operations === 2) {
          entered.resolve();
        }
        await proceed.promise;
        return runAurotroneAgentWriteTransaction((current) => {
          expect(current.db).toBe(database.db);
          transferred.push(borrowAurotroneAgentDatabase(options));
          return database;
        }, options);
      });
    });
    const finished = Promise.all(admitted);
    try {
      await Promise.race([entered.promise, finished]);
      vi.advanceTimersByTime(SQLITE_IDLE_HANDLE_TTL_MS);
      proceed.resolve();
      const databases = await finished;
      vi.advanceTimersByTime(SQLITE_IDLE_HANDLE_TTL_MS);
      expect(databases.every((database) => database.db.isOpen)).toBe(true);
      for (const borrowed of transferred) {
        borrowed.release();
      }
      vi.advanceTimersByTime(SQLITE_IDLE_HANDLE_TTL_MS - 1);
      expect(databases.every((database) => database.db.isOpen)).toBe(true);
      vi.advanceTimersByTime(1);
      expect(databases.every((database) => !database.db.isOpen)).toBe(true);
    } finally {
      proceed.resolve();
      await Promise.allSettled(admitted);
      for (const borrowed of transferred) {
        borrowed.release();
      }
    }
  });

  it("does not invoke an admitted operation after explicit disposal revokes its handle", async () => {
    const target = openAurotroneAgentDatabase({ agentId: "revoked-operation", env });
    const operation = vi.fn();
    const result = withAurotroneAgentDatabaseAsync({ agentId: target.agentId, env }, operation);
    closeAurotroneAgentDatabaseByPath(target.path);
    await expect(result).rejects.toThrow(/closed|revoked/);
    expect(operation).not.toHaveBeenCalled();
  });

  it("releases a CLI one-shot's idle lease for Doctor but keeps a borrowed one", async () => {
    vi.spyOn(databaseProcessRole, "getDatabaseProcessRole").mockReturnValue("cli-oneshot");
    const leasedAgents = async () =>
      (await readActiveAurotroneAgentDatabaseLeasesReadOnly({ env })).map((lease) => lease.agent_id);
    const idle = openAurotroneAgentDatabase({ agentId: "one-shot-idle", env });
    const borrowed = borrowAurotroneAgentDatabase({ agentId: "one-shot-busy", env });
    try {
      vi.advanceTimersByTime(30_000 - 1);
      expect((await leasedAgents()).toSorted()).toEqual(["one-shot-busy", "one-shot-idle"]);
      vi.advanceTimersByTime(1);
      expect(idle.db.isOpen).toBe(false);
      expect(await leasedAgents()).toEqual(["one-shot-busy"]);
    } finally {
      borrowed.release();
    }
    vi.advanceTimersByTime(30_000);
    expect(await leasedAgents()).toEqual([]);
  });

  it("keeps a Gateway's idle lease for the shared retention window", async () => {
    vi.spyOn(databaseProcessRole, "getDatabaseProcessRole").mockReturnValue("gateway");
    const database = openAurotroneAgentDatabase({ agentId: "gateway-idle", env });
    vi.advanceTimersByTime(SQLITE_IDLE_HANDLE_TTL_MS - 1);
    expect(database.db.isOpen).toBe(true);
    expect(await readActiveAurotroneAgentDatabaseLeasesReadOnly({ env })).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(await readActiveAurotroneAgentDatabaseLeasesReadOnly({ env })).toEqual([]);
  });

  it("keeps maintenance handles through CLI idle expiry and seals them at scope release", async () => {
    vi.useRealTimers();
    const lock = await acquireGatewayLock({ env, role: "sqlite-maintenance", allowInTests: true });
    expect(lock).not.toBeNull();
    vi.spyOn(databaseProcessRole, "getDatabaseProcessRole").mockReturnValue("cli-oneshot");
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const agents = ["maintenance-first", "maintenance-second"];
    try {
      const databases = lock!.run(() =>
        agents.map((agentId) =>
          runAurotroneAgentWriteTransaction(
            (database) => {
              database.db
                .exec(`INSERT INTO cache_entries (scope,key,value_json,expires_at,updated_at)
              VALUES ('maintenance','retained','{"retained":true}',100,1)`);
              return database;
            },
            { agentId, env },
          ),
        ),
      );
      vi.advanceTimersByTime(30_000);
      expect(databases.map((database) => database.db.isOpen)).toEqual([true, true]);
      vi.useRealTimers();
      await lock!.release();
      expect(await readActiveAurotroneAgentDatabaseLeasesReadOnly({ env })).toEqual([]);
      for (const database of databases) {
        expect(database.db.isOpen).toBe(false);
        using reopened = nodeSqlite.openNodeSqliteDatabase(database.path, { readOnly: true });
        expect(
          reopened.prepare("SELECT value_json FROM cache_entries WHERE scope='maintenance'").get(),
        ).toEqual({ value_json: '{"retained":true}' });
      }
    } finally {
      vi.useRealTimers();
      await lock!.release();
    }
  });

  it("reinstalls idle eviction when a borrower reads a cached handle without a timer", async () => {
    const options = { agentId: "borrower-idle-rearm", env };
    const database = openAurotroneAgentDatabase(options);
    agentDatabaseBorrowers.idleTimers.get(database.db)?.[Symbol.dispose]();
    agentDatabaseBorrowers.idleTimers.delete(database.db);

    expect(getAurotroneAgentDatabaseIfOpen(options)).toBe(database);
    vi.advanceTimersByTime(SQLITE_IDLE_HANDLE_TTL_MS - 1);
    expect(database.db.isOpen).toBe(true);
    vi.advanceTimersByTime(1);
    expect(database.db.isOpen).toBe(false);
    expect(await readActiveAurotroneAgentDatabaseLeasesReadOnly({ env })).toEqual([]);
  });

  it("keeps an open transaction through expiry and evicts after it finishes", () => {
    const database = openAurotroneAgentDatabase({ agentId: "transaction", env });
    database.db.exec("BEGIN IMMEDIATE");
    try {
      vi.advanceTimersByTime(SQLITE_IDLE_HANDLE_TTL_MS);
      expect(database.db.isOpen).toBe(true);
      expect(database.db.isTransaction).toBe(true);
    } finally {
      database.db.exec("ROLLBACK");
    }
    vi.advanceTimersByTime(SQLITE_IDLE_HANDLE_TTL_MS);
    expect(database.db.isOpen).toBe(false);
  });

  it("shares idle custody between read claims and the writable borrower", async () => {
    const options = { agentId: "completion", env };
    const database = openAurotroneAgentDatabase(options);
    const retained = retainAurotroneAgentDatabaseReadOnly(options);
    if (!retained.found) {
      throw new Error("expected the cached database");
    }
    const second = retainAurotroneAgentDatabaseReadOnly(options);
    if (!second.found) {
      throw new Error("expected the cached database");
    }
    const writer = borrowAurotroneAgentDatabase(options);
    try {
      expect(retained.database.db).toBe(database.db);
      expect(second.database.db).toBe(writer.db);
      vi.advanceTimersByTime(SQLITE_IDLE_HANDLE_TTL_MS);
      expect(retained.claim.isCurrent()).toBe(true);
      expect(database.db.isOpen).toBe(true);
      retained.claim.release();
      vi.advanceTimersByTime(SQLITE_IDLE_HANDLE_TTL_MS);
      expect(second.claim.isCurrent()).toBe(true);
      second.claim.release();
      vi.advanceTimersByTime(SQLITE_IDLE_HANDLE_TTL_MS);
      expect(database.db.isOpen).toBe(true);
      expect(await readActiveAurotroneAgentDatabaseLeasesReadOnly({ env })).toHaveLength(1);
      writer.release();
      vi.advanceTimersByTime(SQLITE_IDLE_HANDLE_TTL_MS - 1);
      expect(database.db.isOpen).toBe(true);
      vi.advanceTimersByTime(1);
      expect(database.db.isOpen).toBe(false);
      expect(retained.claim.isCurrent()).toBe(false);
      expect(await readActiveAurotroneAgentDatabaseLeasesReadOnly({ env })).toEqual([]);
    } finally {
      retained.claim.release();
      second.claim.release();
      writer.release();
    }
  });

  it("retries failed lease cleanup without retaining a closed handle forever", () => {
    const database = openAurotroneAgentDatabase({ agentId: "lease-retry", env });
    const { db: state } = openAurotroneStateDatabase({ env });
    state.exec(`CREATE TEMP TRIGGER fail_agent_lease_release BEFORE DELETE ON agent_database_leases
      BEGIN SELECT RAISE(ABORT, 'blocked lease release'); END`);
    try {
      expect(() => closeAurotroneAgentDatabaseByPath(database.path)).toThrow(
        "blocked lease release",
      );
      expect(database.db.isOpen).toBe(false);
      state.exec("DROP TRIGGER fail_agent_lease_release");
      vi.advanceTimersByTime(SQLITE_IDLE_HANDLE_TTL_MS);
      const current = openAurotroneStateDatabase({ env });
      expect(
        current.db
          .prepare("SELECT lease_id FROM agent_database_leases WHERE agent_id = ?")
          .all(database.agentId),
      ).toEqual([]);
    } finally {
      if (state.isOpen) {
        state.exec("DROP TRIGGER IF EXISTS fail_agent_lease_release");
      }
      closeAurotroneAgentDatabaseByPath(database.path);
    }
  });

  it("reuses an evicted database and repairs a replacement while preserving rows and discovery", () => {
    const options = { agentId: "durability", env };
    const evicted = openAurotroneAgentDatabase(options);
    evicted.db
      .prepare(
        "INSERT INTO auth_profile_state (state_key, state_json, updated_at) VALUES (?, ?, ?)",
      )
      .run("cache-eviction", JSON.stringify({ preserved: true }), 42);
    const registration = listAurotroneRegisteredAgentDatabases({ env }).find(
      (entry) => entry.path === evicted.path,
    );
    expect(registration).toBeDefined();
    vi.advanceTimersByTime(SQLITE_IDLE_HANDLE_TTL_MS);
    expect(evicted.db.isOpen).toBe(false);
    const cachedReopen = openAurotroneAgentDatabase(options);
    expect(cachedReopen).not.toBe(evicted);
    expect(
      listAurotroneRegisteredAgentDatabases({ env }).find((entry) => entry.path === evicted.path),
    ).toEqual(registration);
    vi.advanceTimersByTime(SQLITE_IDLE_HANDLE_TTL_MS);
    expect(cachedReopen.db.isOpen).toBe(false);
    fs.copyFileSync(evicted.path, `${evicted.path}.replacement`);
    fs.renameSync(`${evicted.path}.replacement`, evicted.path);
    const divergent = new (nodeSqlite.requireNodeSqlite().DatabaseSync)(evicted.path);
    try {
      divergent.exec("ALTER TABLE session_nodes DROP COLUMN project_id;");
    } finally {
      divergent.close();
    }
    const reopened = openAurotroneAgentDatabase(options);
    expect(reopened).not.toBe(cachedReopen);
    expect(
      reopened.db
        .prepare("PRAGMA table_info(session_nodes)")
        .all()
        .some((row) => row.name === "project_id"),
    ).toBe(true);
    expect(
      reopened.db
        .prepare("SELECT state_json, updated_at FROM auth_profile_state WHERE state_key = ?")
        .get("cache-eviction"),
    ).toEqual({ state_json: JSON.stringify({ preserved: true }), updated_at: 42 });
    expect(
      listAurotroneRegisteredAgentDatabases({ env }).find((entry) => entry.path === evicted.path),
    ).toMatchObject({
      agentId: options.agentId,
      path: evicted.path,
      schemaVersion: registration!.schemaVersion,
    });
  });

  it("revokes on quarantine and opens a new native handle after quarantine is cleared", () => {
    const options = { agentId: "quarantine", env };
    const database = openAurotroneAgentDatabase(options);
    const open = vi.spyOn(nodeSqlite, "openNodeSqliteDatabase");
    const error = new Error("synthetic quarantine");
    recordAurotroneAgentDatabaseOpenFailure(database.path, error);
    expect(database.db.isOpen).toBe(false);
    expect(() => openAurotroneAgentDatabase(options)).toThrow(error);
    clearAurotroneAgentDatabaseOpenFailure(database.path, { env });
    expect(openAurotroneAgentDatabase(options).db.isOpen).toBe(true);
    expect(open.mock.calls.filter(([pathname]) => pathname === database.path)).toHaveLength(1);
  });
});
