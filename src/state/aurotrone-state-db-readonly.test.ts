import { spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import fsp from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import path from "node:path";
import { constants, DatabaseSync } from "node:sqlite";
import { expectDefined } from "@aurotrone/normalization-core";
import { mapRetainedOperation } from "@aurotrone/worker-runtime/lifecycle";
import { afterEach, expect, it, vi } from "vitest";
import { createFixtureLifetime } from "../../test/helpers/fixture-lifetime.js";
import { awaitGateBeforeSettlement, withinTest } from "../../test/helpers/promise.js";
import { stopChildProcess } from "../../test/helpers/stop-child-process.js";
import { useAutoCleanupTempDirTracker } from "../../test/helpers/temp-dir.js";
import * as nodeSqlite from "../infra/node-sqlite.js";
import { cleanupSnapshotOperations } from "../infra/sqlite-readonly-location-cleanup.js";
import * as sqliteReadOnly from "../infra/sqlite-snapshot-source.js";
import { createDeferredCore } from "../shared/deferred.js";
import { requireNativeSqliteDatabase } from "../test-utils/native-sqlite.js";
import { withAurotroneTestState } from "../test-utils/aurotrone-test-state.js";
import { withTempDir } from "../test-utils/temp-dir.js";
import { clearAurotroneDatabaseQuarantine } from "./aurotrone-quarantine-store.js";
import { seedAurotroneDatabaseQuarantine } from "./aurotrone-quarantine-store.test-support.js";
import { StateDatabaseReadAdmissionInvalidatedError } from "./aurotrone-state-db-async-lifecycle.js";
import {
  closeAurotroneStateDatabaseAsync,
  recordAurotroneStateDatabaseOpenFailure,
} from "./aurotrone-state-db-cache.js";
import { createDanglingSkillWorkshopReviewIndex } from "./aurotrone-state-db-corruption.test-support.js";
import {
  isAurotroneStateDatabaseDefinitelyAbsent,
  executeExistingAurotroneStateRead,
  withSynchronousArtifactPreservingStateSnapshot,
  isArtifactPreservingStateRead,
  withExistingAurotroneStateDatabaseArtifactPreservingReadOnly,
  withExistingAurotroneStateDatabaseArtifactPreservingReadOnlyAsync,
  withExistingAurotroneStateDatabaseReadOnly,
  withArtifactPreservingStateReads,
  withDisposableAurotroneStateReads,
  withAurotroneStateDatabaseReadSnapshot,
} from "./aurotrone-state-db-readonly.js";
import {
  closeAurotroneStateDatabaseForTest,
  openAurotroneStateDatabase,
  runAurotroneStateWriteTransaction,
} from "./aurotrone-state-db.js";

function createOptions(stateDir: string) {
  return {
    env: { AUROTRONE_STATE_DIR: stateDir, AUROTRONE_TEST_FAST: "1" },
    path: path.join(stateDir, "state", "aurotrone.sqlite"),
  };
}

function createClosedState(stateDir: string) {
  const options = createOptions(stateDir);
  openAurotroneStateDatabase(options);
  closeAurotroneStateDatabaseForTest();
  return options;
}

const snapshot = <T>(operation: () => T) =>
  withArtifactPreservingStateReads(() => withSynchronousArtifactPreservingStateSnapshot(operation));

function createWalFixture(root: string) {
  const options = createClosedState(root);
  const writer = new DatabaseSync(options.path);
  writer.exec(
    "PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0; CREATE TABLE held(value TEXT); INSERT INTO held VALUES ('first');",
  );
  const read = () =>
    withExistingAurotroneStateDatabaseReadOnly(
      ({ db }) => db.prepare("SELECT value FROM held").get()?.value,
      options,
    );
  const artifacts = () =>
    ["", "-wal", "-shm"].map((suffix) => fs.readFileSync(options.path + suffix));
  return { options, writer, read, artifacts };
}

const fixture = createFixtureLifetime();
const tempDirs = useAutoCleanupTempDirTracker((cleanup) =>
  afterEach(async () => {
    await fixture.cleanup();
    vi.restoreAllMocks();
    closeAurotroneStateDatabaseForTest();
    cleanup();
  }),
);

it("keeps authoritative state availability through missing paths and filesystem failures", async () => {
  await withTempDir("aurotrone-state-availability-", async (root) => {
    const options = createOptions(root);
    const asyncRead = (selected = options) =>
      withExistingAurotroneStateDatabaseArtifactPreservingReadOnlyAsync(() => {
        throw new Error("An unavailable source reached its read callback");
      }, selected);
    await expect(asyncRead()).resolves.toBeUndefined();
    fs.writeFileSync(path.join(root, "file"), "not a directory");
    await expect(
      asyncRead({ ...options, path: path.join(root, "file", "state.sqlite") }),
    ).rejects.toMatchObject({ code: "ENOTDIR" });
    expect(
      isAurotroneStateDatabaseDefinitelyAbsent({
        ...options.env,
        AUROTRONE_STATE_DIR: path.join(root, "file"),
      }),
    ).toBe(false);
    expect(isAurotroneStateDatabaseDefinitelyAbsent(options.env)).toBe(true);
    openAurotroneStateDatabase(options);
    const observeMissingPath = (retained: boolean) => {
      const probe = vi.spyOn(fs, "lstatSync").mockImplementation(() => {
        throw Object.assign(new Error("synthetic missing-path observation"), { code: "ENOENT" });
      });
      syncBuiltinESMExports();
      try {
        expect(isAurotroneStateDatabaseDefinitelyAbsent(options.env)).toBe(!retained);
        expect(probe).toHaveBeenCalledTimes(retained ? 0 : 1);
      } finally {
        probe.mockRestore();
        syncBuiltinESMExports();
      }
    };
    observeMissingPath(true);
    closeAurotroneStateDatabaseForTest();
    await withAurotroneStateDatabaseReadSnapshot(async () => observeMissingPath(true), options);
    snapshot(() =>
      withExistingAurotroneStateDatabaseReadOnly(() => observeMissingPath(true), options),
    );
    observeMissingPath(false);
    expect(fs.existsSync(options.path)).toBe(true);
  });
});

it("preserves query authorization denial and recovers the cached reader", async () => {
  await withAurotroneTestState({ label: "state-readonly-authorizer" }, async ({ env }) => {
    const options = { env };
    const opened = openAurotroneStateDatabase(options);
    let denied = false;
    const operation = vi.fn(({ db }: { db: typeof opened.db }) => {
      requireNativeSqliteDatabase(db).setAuthorizer((action) => {
        if (action === constants.SQLITE_SELECT && !denied) {
          denied = true;
          return constants.SQLITE_DENY;
        }
        return constants.SQLITE_OK;
      });
      return db.prepare("SELECT role FROM schema_meta").get();
    });
    try {
      expect(() => withExistingAurotroneStateDatabaseReadOnly(operation, options)).toThrow(
        /not authorized/,
      );
    } finally {
      requireNativeSqliteDatabase(opened.db).setAuthorizer(null);
    }
    expect(denied).toBe(true);
    expect(operation).toHaveBeenCalledTimes(1);
    expect(
      withExistingAurotroneStateDatabaseReadOnly(({ db }) => {
        expect(db).toBe(opened.db);
        return db.prepare("SELECT role FROM schema_meta").get();
      }, options),
    ).toEqual({ role: "global" });
  });
});

it("waits for a transient database lock before a fresh read-only schema inspection", ({ signal }) =>
  fixture.run(async () => {
    signal.throwIfAborted();
    const stateDir = tempDirs.make("aurotrone-state-readonly-busy-");
    const options = createOptions(stateDir);
    await fsp.mkdir(path.dirname(options.path), { recursive: true });
    signal.throwIfAborted();
    const setup = new DatabaseSync(options.path);
    try {
      setup.exec("CREATE TABLE held(value TEXT); INSERT INTO held VALUES ('committed');");
    } finally {
      setup.close();
    }
    const before = fs.readFileSync(options.path);
    const child = spawn(
      process.execPath,
      [
        "--input-type=module",
        "--eval",
        `
            import { DatabaseSync } from "node:sqlite";
            const db = new DatabaseSync(process.argv[1]);
            db.exec("BEGIN EXCLUSIVE; UPDATE held SET value = 'uncommitted';");
            process.once("message", () => {
              setTimeout(() => {
                db.exec("ROLLBACK");
                db.close();
                process.disconnect();
              }, 200);
            });
            process.send({ locked: true });
          `,
        options.path,
      ],
      { stdio: ["ignore", "ignore", "pipe", "ipc"] },
    );
    let stderr = "";
    const closed = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>(
      (resolve) => {
        child.once("close", (code, exitSignal) => resolve({ code, signal: exitSignal }));
      },
    );
    try {
      expectDefined(child.stderr, "SQLite lock child stderr pipe").on("data", (chunk) => {
        stderr += String(chunk);
      });
      const [ready] = await withinTest(
        awaitGateBeforeSettlement(
          once(child, "message", { signal }),
          closed,
          "SQLite lock child exited before acquiring its exclusive lock",
        ),
        signal,
      );
      expect(ready).toEqual({ locked: true });
      child.send({ release: true });
      const rows = withExistingAurotroneStateDatabaseReadOnly(({ db }) => {
        expect(() => db.exec("INSERT INTO held VALUES ('unexpected')")).toThrow(/readonly/);
        expect(db.prepare("PRAGMA integrity_check").get()).toEqual({ integrity_check: "ok" });
        return db.prepare("SELECT value FROM held").all();
      }, options);
      expect(rows).toEqual([{ value: "committed" }]);
      expect(await withinTest(closed, signal), stderr).toEqual({ code: 0, signal: null });
      expect(fs.readFileSync(options.path)).toEqual(before);
    } finally {
      await fixture.verifyCleanup(async () => {
        await stopChildProcess(child, 5_000);
        await closed;
      });
    }
  }));

it("reads only active disposable scopes directly and revokes inherited async access", async () => {
  await withTempDir("aurotrone-state-disposable-", async (root) => {
    const outer = createOptions(path.join(root, "outer"));
    const inner = createOptions(path.join(root, "inner"));
    const source = createOptions(path.join(root, "source"));
    const paths = [outer, inner, source];
    for (const options of paths) {
      fs.mkdirSync(path.dirname(options.path), { recursive: true });
      const db = new DatabaseSync(options.path);
      db.exec(
        "PRAGMA journal_mode = WAL; CREATE TABLE held(value TEXT); INSERT INTO held VALUES ('committed')",
      );
      db.close();
    }
    const read = (options: ReturnType<typeof createOptions>) =>
      withExistingAurotroneStateDatabaseArtifactPreservingReadOnlyAsync(({ db }) => {
        expect(isArtifactPreservingStateRead()).toBe(true);
        expect(db.prepare("SELECT value FROM held").get()).toEqual({ value: "committed" });
        expect(() => db.exec("INSERT INTO held VALUES ('unexpected')")).toThrow(/readonly/);
        return requireNativeSqliteDatabase(db).location();
      }, options);
    const sourceBefore = fs.readFileSync(source.path);
    const released = createDeferredCore();
    let descendant: Promise<unknown> | undefined;
    await withDisposableAurotroneStateReads(outer.path, async () => {
      expect(await read(outer)).toBe(outer.path);
      await withDisposableAurotroneStateReads(inner.path, async () => {
        expect(await read(outer)).toBe(outer.path);
        expect(await read(inner)).toBe(inner.path);
        expect(await read(source)).not.toBe(source.path);
        descendant = released.promise.then(() => read(inner));
      });
      expect(await read(inner)).not.toBe(inner.path);
      expect(await read(outer)).toBe(outer.path);
      released.resolve();
      await expect(descendant).rejects.toBeInstanceOf(StateDatabaseReadAdmissionInvalidatedError);
    });
    expect(await read(outer)).not.toBe(outer.path);
    expect(fs.readFileSync(source.path)).toEqual(sourceBefore);
    expect(fs.readdirSync(path.dirname(source.path))).toEqual(["aurotrone.sqlite"]);
  });
});
it("requires Doctor for the exact dangling Workshop index without changing its source", async () => {
  await withTempDir("aurotrone-state-readonly-dangling-workshop-", async (stateDir) => {
    const options = createClosedState(stateDir);
    createDanglingSkillWorkshopReviewIndex(options.path);
    const before = fs.readFileSync(options.path);

    await expect(
      Promise.resolve().then(() =>
        withExistingAurotroneStateDatabaseArtifactPreservingReadOnly(
          ({ db }) => db.prepare("SELECT role FROM schema_meta").get(),
          options,
        ),
      ),
    ).rejects.toThrow(/legacy-workshop-review-index.*aurotrone doctor --fix/);
    expect(fs.readFileSync(options.path).equals(before), options.path).toBe(true);
  });
});
it("reuses an idle writer but isolates its transaction", async () => {
  await withTempDir("aurotrone-state-readonly-isolated-", async (stateDir) => {
    const options = createOptions(stateDir);
    const opened = openAurotroneStateDatabase(options);
    opened.db.exec("CREATE TABLE held(value TEXT); INSERT INTO held VALUES ('original');");
    let called = false;
    const idle = withExistingAurotroneStateDatabaseArtifactPreservingReadOnlyAsync(({ db }) => {
      called = true;
      expect(isArtifactPreservingStateRead()).toBe(true);
      expect(db).toBe(opened.db);
      return db.prepare("SELECT value FROM held").all();
    }, options);
    expect(called).toBe(true);
    expect(isArtifactPreservingStateRead()).toBe(false);
    const writer = opened.db;
    writer.exec("BEGIN; UPDATE held SET value = 'uncommitted';");
    try {
      expect(await idle).toEqual([{ value: "original" }]);
      expect(writer.isTransaction).toBe(true);
      const result = await withExistingAurotroneStateDatabaseArtifactPreservingReadOnlyAsync(
        ({ db, path: pathname }) => {
          expect(db).not.toBe(writer);
          expect(pathname).toBe(options.path);
          return db.prepare("SELECT value FROM held").all();
        },
        options,
      );
      expect(result).toEqual([{ value: "original" }]);
      expect(writer.isTransaction).toBe(true);
      expect(writer.prepare("SELECT value FROM held").all()).toEqual([{ value: "uncommitted" }]);
    } finally {
      writer.exec("ROLLBACK");
    }
  });
});

it.each([
  { failure: "quarantine", composite: false },
  { failure: "callback", composite: true },
] as const)(
  "cleans the async snapshot after $failure rejection (composite: $composite)",
  async ({ failure, composite }) => {
    await withTempDir("aurotrone-state-readonly-admission-", async (stateDir) => {
      const options = createClosedState(stateDir);
      const refused = new Error("synthetic readonly verification failure");
      let preparedLocation: string | undefined;
      let failurePublished = false;
      if (composite) {
        const start = sqliteReadOnly.startSqliteReadOnlyLocationAsync;
        vi.spyOn(sqliteReadOnly, "startSqliteReadOnlyLocationAsync").mockImplementationOnce(
          (...args) => {
            const preparation = start(...args);
            return {
              ...preparation,
              ...mapRetainedOperation(preparation, (prepared) => {
                preparedLocation = prepared.location;
                return prepared;
              }),
            };
          },
        );
      } else {
        const prepare = sqliteReadOnly.prepareSqliteReadOnlyLocation;
        vi.spyOn(sqliteReadOnly, "prepareSqliteReadOnlyLocation").mockImplementationOnce(
          async (...args) => {
            const prepared = await prepare(...args);
            preparedLocation = prepared.location;
            seedAurotroneDatabaseQuarantine({
              env: options.env,
              kind: "state",
              path: options.path,
              reason: "synthetic readonly quarantine",
            });
            failurePublished = true;
            return prepared;
          },
        );
      }
      const operation = vi.fn(() => {
        throw refused;
      });
      try {
        const result = composite
          ? withArtifactPreservingStateReads(() =>
              withAurotroneStateDatabaseReadSnapshot(
                async () => withExistingAurotroneStateDatabaseReadOnly(operation, options),
                options,
              ),
            )
          : withExistingAurotroneStateDatabaseArtifactPreservingReadOnlyAsync(operation, options);
        if (failure !== "quarantine") {
          await expect(result).rejects.toBe(refused);
        } else {
          await expect(result).rejects.toThrow("synthetic readonly quarantine");
        }
        if (failure === "callback") {
          expect(operation).toHaveBeenCalledOnce();
        } else {
          expect(failurePublished).toBe(true);
          expect(operation).not.toHaveBeenCalled();
        }
        expect(preparedLocation).toBeDefined();
        expect(fs.existsSync(path.dirname(preparedLocation!))).toBe(false);
        expect(isArtifactPreservingStateRead()).toBe(false);
      } finally {
        clearAurotroneDatabaseQuarantine(options.path, { env: options.env });
      }
    });
  },
);

it.each(["synchronous", "report"])(
  "shares one %s snapshot reader and refreshes committed WAL next time",
  async (mode) => {
    await withTempDir("aurotrone-metadata-snapshot-", async (root) => {
      const { options, writer, read, artifacts } = createWalFixture(root);
      const open = vi.spyOn(nodeSqlite, "openNodeSqliteDatabase");
      const openedReaders = () =>
        open.mock.calls.filter(
          ([location, opts]) => location.includes("database.sqlite") && opts?.readOnly,
        );
      const run = (operation: () => unknown) =>
        mode === "synchronous"
          ? snapshot(operation)
          : withArtifactPreservingStateReads(() =>
              withAurotroneStateDatabaseReadSnapshot(async () => operation(), options),
            );
      try {
        const before = artifacts();
        await run(() => {
          expect(read()).toBe("first");
          expect(read()).toBe("first");
        });
        expect(openedReaders()).toHaveLength(1);
        artifacts().forEach((data, i) => expect(data.equals(before[i]!), `SQLite ${i}`).toBe(true));
        await run(() => {
          expect(read()).toBe("first");
          writer.exec("UPDATE held SET value='second'");
          expect(read()).toBe("first");
        });
        expect(openedReaders()).toHaveLength(2);
        await run(() => expect(read()).toBe("second"));
        expect(openedReaders()).toHaveLength(3);
        await expect(
          Promise.resolve().then(() =>
            run(() => {
              read();
              throw new Error("consumer failure");
            }),
          ),
        ).rejects.toThrow("consumer failure");
        await run(() => expect(read()).toBe("second"));
        expect(openedReaders()).toHaveLength(5);
        expect(
          open.mock.results.every((result) => result.type !== "return" || !result.value.isOpen),
        ).toBe(true);
        if (mode === "synchronous") {
          expect(() => snapshot(() => Promise.resolve(1))).toThrow("must remain synchronous");
          expect(() =>
            withExistingAurotroneStateDatabaseReadOnly(() => Promise.resolve(1), options),
          ).toThrow("SQLite source read must remain synchronous");
          expect(open.mock.results.every((r) => r.type !== "return" || !r.value.isOpen)).toBe(true);
        }
      } finally {
        writer.close();
      }
    });
  },
);

it("keeps the original synchronous snapshot while retained current reads see later commits", async () => {
  await withTempDir("aurotrone-retained-inherited-snapshot-", async (root) => {
    const options = createClosedState(root);
    const writer = new DatabaseSync(options.path);
    writer.exec("PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0");
    writer
      .prepare("INSERT INTO config_machine_state VALUES (?, ?, ?)")
      .run("retained.snapshot.fixture", '"first"', 1);
    const controller = new AbortController();
    const pending: Array<ReturnType<typeof executeExistingAurotroneStateRead>> = [];
    const legacyRead = () =>
      withExistingAurotroneStateDatabaseReadOnly(
        ({ db }) =>
          db
            .prepare("SELECT value_json FROM config_machine_state WHERE state_key = ?")
            .get("retained.snapshot.fixture")?.value_json,
        options,
      );
    const startRead = (current = false) => {
      pending.push(
        executeExistingAurotroneStateRead(
          options,
          { type: "tui.lastSession.read", stateKey: "retained.snapshot.fixture" },
          { current, signal: controller.signal },
        ),
      );
    };
    try {
      snapshot(() => {
        expect(legacyRead()).toBe('"first"');
        writer
          .prepare(
            "UPDATE config_machine_state SET value_json = ?, updated_at_ms = 2 WHERE state_key = ?",
          )
          .run('"second"', "retained.snapshot.fixture");
        const prepare = vi.spyOn(DatabaseSync.prototype, "prepare").mockImplementation(() => {
          throw new Error("Retained read prepared SQLite on the caller thread");
        });
        const exec = vi.spyOn(DatabaseSync.prototype, "exec").mockImplementation(() => {
          throw new Error("Retained read executed SQLite on the caller thread");
        });
        try {
          startRead();
          startRead(true);
          startRead();
          expect(prepare).not.toHaveBeenCalled();
          expect(exec).not.toHaveBeenCalled();
        } finally {
          prepare.mockRestore();
          exec.mockRestore();
        }
        expect(legacyRead()).toBe('"first"');
      });
      const replies = await Promise.all(pending);
      expect(
        replies.map((reply) => {
          if (!reply?.ok || reply.type !== "tui.lastSession.read") {
            throw new Error("Retained state read returned the wrong domain reply");
          }
          return reply.row?.value_json;
        }),
      ).toEqual(['"first"', '"second"', '"first"']);
    } finally {
      controller.abort(new Error("Snapshot proof finished"));
      await Promise.allSettled(pending);
      await closeAurotroneStateDatabaseAsync();
      await cleanupSnapshotOperations();
      writer.close();
    }
  });
});

it("reads fresh authority without replacing an inherited discovery snapshot", async () => {
  await withTempDir("aurotrone-current-snapshot-", async (root) => {
    const { options, writer, read, artifacts } = createWalFixture(root);
    const current = () =>
      withSynchronousArtifactPreservingStateSnapshot(() => [read(), read()], {
        current: options,
      });
    const inspect = () => {
      expect(read()).toBe("first");
      writer.exec("UPDATE held SET value='revoked'");
      const before = artifacts();
      expect(current()).toEqual(["revoked", "revoked"]);
      artifacts().forEach((data, i) => expect(data.equals(before[i]!), `SQLite ${i}`).toBe(true));
      expect(read()).toBe("first");
      expect(() =>
        withSynchronousArtifactPreservingStateSnapshot(
          () => {
            expect(read()).toBe("revoked");
            throw new Error("authority consumer failed");
          },
          { current: options },
        ),
      ).toThrow("authority consumer failed");
      expect(read()).toBe("first");
      writer.exec("UPDATE held SET value='later'");
      expect(current()).toEqual(["later", "later"]);
      expect(read()).toBe("first");
      writer.exec("UPDATE held SET value='composite'");
      const prepare = vi.spyOn(sqliteReadOnly, "prepareSqliteReadOnlyLocationSync");
      try {
        expect(
          withSynchronousArtifactPreservingStateSnapshot(() => [read(), ...current()], {
            current: options,
          }),
        ).toEqual(["composite", "composite", "composite"]);
        expect(prepare).toHaveBeenCalledOnce();
      } finally {
        prepare.mockRestore();
      }
      expect(read()).toBe("first");
      const foreign = createOptions(path.join(root, "foreign"));
      openAurotroneStateDatabase(foreign).db.exec(
        "CREATE TABLE held(value TEXT); INSERT INTO held VALUES ('committed');",
      );
      runAurotroneStateWriteTransaction(({ db }) => {
        db.exec("UPDATE held SET value='uncommitted'");
        expect(
          withSynchronousArtifactPreservingStateSnapshot(
            () =>
              withExistingAurotroneStateDatabaseReadOnly(
                ({ db: reader }) => reader.prepare("SELECT value FROM held").get()?.value,
                foreign,
              ),
            { current: options },
          ),
        ).toBe("committed");
      }, foreign);
    };
    try {
      await withArtifactPreservingStateReads(() =>
        withAurotroneStateDatabaseReadSnapshot(async () => {
          inspect();
          await Promise.resolve();
          writer.exec("UPDATE held SET value='after-await'");
          expect(current()).toEqual(["after-await", "after-await"]);
          expect(read()).toBe("first");
        }, options),
      );
    } finally {
      writer.close();
      await closeAurotroneStateDatabaseAsync();
    }
  });
});

it.each(["admission", "cleanup"] as const)(
  "rejects a scoped metadata %s failure without reusing invalid state",
  async (phase) => {
    await withTempDir("aurotrone-metadata-failure-", async (root) => {
      const options = createClosedState(root);
      const failure = new Error("synthetic verification failure");
      const read = () => withExistingAurotroneStateDatabaseReadOnly(() => 1, options);
      const scope = (operation = read) => snapshot(operation);
      if (phase === "admission") {
        scope(() => {
          expect(read()).toBe(1);
          recordAurotroneStateDatabaseOpenFailure(options.path, failure);
          expect(read).toThrow("synthetic verification failure");
          return 1;
        });
      } else {
        const prepare = sqliteReadOnly.prepareSqliteReadOnlyLocationSync;
        let cleanup: (() => boolean) | undefined;
        vi.spyOn(sqliteReadOnly, "prepareSqliteReadOnlyLocationSync").mockImplementationOnce(
          (pathname) => {
            const prepared = prepare(pathname);
            cleanup = prepared.cleanup;
            return {
              ...prepared,
              cleanup: vi
                .fn()
                .mockImplementationOnce(() => false)
                .mockImplementation(prepared.cleanup),
            };
          },
        );
        try {
          expect(() => scope()).toThrow("metadata snapshot cleanup failed");
          expect(scope()).toBe(1);
        } finally {
          cleanup?.();
        }
      }
    });
  },
);
