import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AurotroneStateWorkerContext } from "./aurotrone-state-worker-context.types.js";

const fixture = vi.hoisted(() => ({ open: vi.fn(), close: vi.fn() }));
vi.mock("../infra/runtime-process-url.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../infra/runtime-process-url.js")>()),
  resolveRuntimeProcessEntrypointUrl: () => new URL("file:///fixture/worker.js"),
}));
// mock-isolation: Keep real broker actors and worker processes outside this retained-actor fixture.
vi.mock("../infra/sqlite-worker-store.js", () => ({
  openSharedStateSqliteWorkerStore: fixture.open,
  closeUnclaimedSharedStateSqliteWorkers: async () => {},
  hasUnclaimedSharedStateSqliteCleanup: () => false,
  isSqliteWorkerStoreAvailable: () => true,
  getSqliteWorkerActorIdentity: () => ({ identity: { key: "file:fixture" } }),
  retireSqliteWorkerActor: async () => {},
  SqliteWorkerError: Error,
}));
vi.mock("../logging/subsystem.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../logging/subsystem.js")>()),
  createSubsystemLogger: () => ({ warn: () => {} }),
}));
vi.mock("../shared/global-singleton.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../shared/global-singleton.js")>()),
  resolveGlobalSingleton: (_key: unknown, f: () => unknown) => f(),
}));
// mock-isolation: Keep the process-wide database cache and lifecycle registrations outside this owner-only fixture.
vi.mock("./aurotrone-state-db-cache.js", () => ({
  publishAurotroneStateDatabaseWorkerAdmission: () => {},
  assertPublishedAurotroneStateDatabaseLifecycle: () => {},
  registerAurotroneStateDatabaseAsyncResource: () => {},
  registerAurotroneStateDatabaseLifecycleListener: () => {},
}));
vi.mock("./aurotrone-state-worker-memory-pressure.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./aurotrone-state-worker-memory-pressure.js")>()),
  createStateWorkerMemoryPressureSubscription: () => () => {},
}));
vi.mock("./aurotrone-state-worker-operation.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./aurotrone-state-worker-operation.js")>()),
  assertAurotroneStateWorkerActorPath: () => {},
  assertAurotroneStateWorkerSchemaContext: () => {},
  captureAurotroneStateWorkerOpeningGuard: () => ({
    run: (f: () => unknown) => f(),
    assertCurrent: () => {},
  }),
}));
import { getAurotroneStateWorkerOwner } from "./aurotrone-state-worker-owner.js";
const installation = {
  root: "/old",
  version: "2026.10.5",
  cliVersion: "2026.10.8",
  databasePath: "/fixture.db",
};
function context(policy: typeof installation | undefined): AurotroneStateWorkerContext {
  return {
    gatewayServiceInstallation: policy,
    admission: {
      identity: { key: "file:fixture", canonicalPath: "/fixture.db" },
      databasePath: "/fixture.db",
      coordinationKey: "fixture",
      isCurrent: () => true,
      assertCurrent: () => {},
    },
    environment: { AUROTRONE_STATE_DIR: "/fixture" },
  };
}
describe("worker policy owner comparisons", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    fixture.open.mockImplementation(async () => ({
      execute: async () => undefined,
      close: fixture.close,
    }));
    fixture.close.mockResolvedValue(undefined);
  });
  it("reuses a live actor for equivalent cloned installation facts", async () => {
    const owner = getAurotroneStateWorkerOwner();
    const store = (await owner.open(context(installation)))!;
    const release = owner.retainOperation(store);
    try {
      expect(await owner.open(context(structuredClone(installation)))).toBe(store);
      expect(fixture.open).toHaveBeenCalledTimes(1);
      expect(fixture.close).not.toHaveBeenCalled();
    } finally {
      await release();
      await owner.close();
    }
  });
  it.each(["root", "version", "cliVersion", "databasePath"] as const)(
    "refuses changed %s while actor is retained, without joining close",
    async (field) => {
      const owner = getAurotroneStateWorkerOwner();
      const store = (await owner.open(context(installation)))!;
      const release = owner.retainOperation(store);
      try {
        await expect(
          owner.open(context({ ...installation, [field]: installation[field] + "-changed" })),
        ).rejects.toThrow("policy changed while its actor is in use");
        expect(fixture.close).not.toHaveBeenCalled();
      } finally {
        await release();
        await owner.close();
      }
    },
  );
  it.each([false, true])(
    "refuses missing/present policy transitions with a retained actor (%s)",
    async (reverse) => {
      const owner = getAurotroneStateWorkerOwner();
      const store = (await owner.open(context(reverse ? installation : undefined)))!;
      const release = owner.retainOperation(store);
      try {
        await expect(owner.open(context(reverse ? undefined : installation))).rejects.toThrow(
          "policy changed while its actor is in use",
        );
        expect(fixture.close).not.toHaveBeenCalled();
      } finally {
        await release();
        await owner.close();
      }
    },
  );
  it("refuses to join an already-retiring actor held by a live operation", async () => {
    let settleClose!: () => void;
    fixture.close.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          settleClose = resolve;
        }),
    );
    const owner = getAurotroneStateWorkerOwner();
    const store = (await owner.open(context(installation)))!;
    const release = owner.retainOperation(store);
    const closing = owner.close();
    await expect(owner.open(context(structuredClone(installation)))).rejects.toThrow(
      "is retiring while its actor is in use",
    );
    await release();
    settleClose();
    await closing;
  });
});
