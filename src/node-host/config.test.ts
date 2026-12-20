import type { ChildProcess } from "node:child_process";
import fsSync from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { isMainThread } from "node:worker_threads";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  bytesToBase64url,
  fingerprint,
  formatIrohEndpointKey,
  randomBytes,
  signStatement,
} from "../../packages/aurotrone-id-protocol/src/index.js";
import { buildWorld, WORLD_NOW } from "../../packages/aurotrone-id-protocol/src/testing/world.js";
import { runManagedCommand } from "../../scripts/lib/managed-child-process.mts";
import { createBoundedChildOutput } from "../../test/helpers/bounded-child-output.js";
import { createFixtureLifetime } from "../../test/helpers/fixture-lifetime.js";
import {
  awaitGateBeforeSettlement,
  createDeferred,
  withinTest,
} from "../../test/helpers/promise.js";
import { requireNodeSqlite } from "../infra/node-sqlite.js";
import { resolveRuntimeWorkerArgv, resolveRuntimeWorkerUrl } from "../infra/runtime-worker-url.js";
import { logInfo } from "../logger.js";
import { writeConfigMachineState } from "../state/config-machine-state-write.js";
import { readConfigMachineState } from "../state/config-machine-state.js";
import * as stateReads from "../state/aurotrone-state-db-readonly.js";
import {
  closeAurotroneStateDatabaseAsync,
  closeAurotroneStateDatabaseForTest,
  openAurotroneStateDatabase,
} from "../state/aurotrone-state-db.js";
import { readConfigMachineStateWithMetadata } from "../test-utils/config-machine-state.js";
import { observeMainThreadSql } from "../test-utils/main-thread-sql-spies.test-support.js";
import { nodeHostConfigRuntimeEntrypoint } from "./config-runtime.test-support.js";
import {
  configureNodeHost,
  loadNodeHostConfig,
  NODE_HOST_CONFIG_KEY,
  refreshNodeHostAurotroneIdTarget,
  type NodeHostConfig,
} from "./config.js";
import { dialableNodeHostAurotroneIdTarget, type NodeV1Target } from "./aurotrone-id-target.js";

const fixtureDigest = ["fixture", "digest"].join("-");
const fixture = createFixtureLifetime();

async function idTarget(bindingSeq = 1, snapshotSeq = bindingSeq): Promise<NodeV1Target> {
  const world = await buildWorld();
  return {
    hostname: world.binding.body.hostname,
    pin: {
      auro_id: world.binding.body.auro_id,
      root_fp: await fingerprint(world.rootPub),
      binding_seq: bindingSeq,
      k_gw: world.gateway.pub,
    },
    evidence: {
      root_pub: world.rootPub,
      binding: await signStatement(
        "ServerBinding",
        {
          ...world.binding.body,
          binding_seq: bindingSeq,
          k_srv: bindingSeq === 1 ? world.server.peer : world.mallory.peer,
        },
        world.root,
      ),
    },
    relayUrl: "https://relay.example/",
    discoveryUrl: "https://discovery.example",
    freshness: {
      auro_id: world.binding.body.auro_id,
      snapshot: {
        seq: snapshotSeq,
        issued_at: WORLD_NOW,
        binding_seq: bindingSeq,
        k_gw: world.gateway.pub,
      },
    },
  };
}

vi.mock("../logger.js", () => ({ logInfo: vi.fn() }));

async function runConcurrentImplicitConfigures(
  stateDir: string,
  signal: AbortSignal,
): Promise<[NodeHostConfig, NodeHostConfig]> {
  const workerUrl = resolveRuntimeWorkerUrl(nodeHostConfigRuntimeEntrypoint);
  const cancellation = new AbortController();
  const childSignal = AbortSignal.any([signal, cancellation.signal]);
  const workers = ["candidate-a", "candidate-b"].map((candidate, index) => {
    const ready = createDeferred<ChildProcess>();
    const stderr = createBoundedChildOutput();
    let config: NodeHostConfig | undefined;
    const outcome = fixture.track(
      runManagedCommand({
        bin: process.execPath,
        args: [...resolveRuntimeWorkerArgv(workerUrl), candidate, String(index + 1)],
        env: { ...process.env, AUROTRONE_STATE_DIR: stateDir },
        shell: false,
        stdio: ["ignore", "ignore", "pipe", "ipc"],
        signal: childSignal,
        requireProcessTreeExit: process.platform !== "win32",
        onReady(child) {
          child.stderr!.on("data", stderr.append);
          child.on("message", (message: "ready" | NodeHostConfig) => {
            if (message === "ready") {
              ready.resolve(child);
            } else {
              config = message;
            }
          });
        },
      }).then((code) => {
        if (code !== 0) {
          throw new Error(`configure worker failed (${code}): ${stderr.text()}`);
        }
        if (!config) {
          throw new Error("configure worker produced no result");
        }
        return config;
      }),
    );
    return {
      ready: awaitGateBeforeSettlement(
        ready.promise,
        outcome,
        "configure worker exited before the start barrier",
      ),
      outcome,
    };
  });

  try {
    const children = await withinTest(Promise.all(workers.map(({ ready }) => ready)), signal);
    for (const child of children) {
      child.send("start");
    }
    const outcomes = await Promise.all(workers.map(({ outcome }) => outcome));
    const first = outcomes[0];
    const second = outcomes[1];
    if (!first || !second) {
      throw new Error("expected two concurrent configure results");
    }
    return [first, second];
  } finally {
    cancellation.abort();
    await Promise.allSettled(workers.map(({ outcome }) => outcome));
  }
}

describe("node-host SQLite config", () => {
  afterEach(async () => {
    vi.restoreAllMocks();
    await closeAurotroneStateDatabaseAsync();
    closeAurotroneStateDatabaseForTest();
    await fixture.cleanup();
  });

  function makeTestEnv() {
    const stateDir = fixture.createTempDir("aurotrone-node-host-config-");
    const env = { ...process.env, AUROTRONE_STATE_DIR: stateDir };
    return {
      env,
      stateDir,
      databasePath: path.join(stateDir, "state", "aurotrone.sqlite"),
      configure: (overrides: Partial<Parameters<typeof configureNodeHost>[0]> = {}) =>
        configureNodeHost({ fallbackDisplayName: "node", gateway: {}, env, ...overrides }),
      load: () => loadNodeHostConfig(env),
    };
  }

  it("preserves the v2 route across restart and rejects forks, stale completions and rejoined grants", async () => {
    const { env, configure, load } = makeTestEnv();
    const digest = () => bytesToBase64url(randomBytes(32));
    const bindingDigest = digest();
    const initial = {
      v: 2 as const,
      hostname: "node.example",
      auroId: "node:fixture",
      generation: "g2",
      bindingDigest,
      inviteId: "fbcf4bfb-3a7f-46b8-b817-22218c9f69bf",
      requestId: digest(),
      discoveryUrl: "https://discovery.example",
      relayUrl: "https://relay.example/",
      peerKey: formatIrohEndpointKey(randomBytes(32)),
      nodeKeyId: digest(),
      scopeDigest: digest(),
      grantId: "node-grant",
      route: { bindingDigest, revision: 0, routeDigest: digest() },
    };
    const gateway = { kind: "aurotrone-id" as const, aurotroneId: initial };
    const { nodeId } = await configure({ gateway });
    const advanced = { ...initial, route: { bindingDigest, revision: 1, routeDigest: digest() } };
    const persist = (target: typeof initial) =>
      refreshNodeHostAurotroneIdTarget({ env, nodeId, expected: initial, target });
    await expect(persist(advanced)).resolves.toEqual(advanced);
    await expect(persist(initial)).rejects.toThrow("advanced during refresh");
    await expect(
      persist({ ...advanced, route: { ...advanced.route, routeDigest: digest() } }),
    ).rejects.toThrow("conflicting node routes");
    await configure({ gateway });
    await closeAurotroneStateDatabaseAsync();
    expect((await load())?.gateway?.aurotroneId).toEqual(advanced);
    await configure({
      gateway: {
        ...gateway,
        aurotroneId: { ...initial, grantId: "new-grant", requestId: digest() },
      },
    });
    await expect(persist(advanced)).rejects.toThrow("configuration changed");
  });

  it("retains stronger Aurotrone ID trust when startup rewrites a stale saved endpoint", async () => {
    const { configure, load } = makeTestEnv();
    const initial = await idTarget();
    const advanced = await idTarget(2, 3);
    await configure({ gateway: { kind: "aurotrone-id", aurotroneId: initial } });
    await configure({ gateway: { kind: "aurotrone-id", aurotroneId: advanced } });
    await configure({
      gateway: { kind: "aurotrone-id", aurotroneId: initial },
      displayName: "Updated display name",
    });
    await closeAurotroneStateDatabaseAsync();
    await expect(load()).resolves.toMatchObject({
      displayName: "Updated display name",
      gateway: { kind: "aurotrone-id", aurotroneId: advanced },
    });
    await configure({
      gateway: {
        kind: "aurotrone-id",
        aurotroneId: {
          ...initial,
          discoveryUrl: "https://next-discovery.example",
          relayUrl: "https://next-relay.example/",
        },
      },
    });
    await closeAurotroneStateDatabaseAsync();
    await expect(load()).resolves.toMatchObject({
      gateway: {
        aurotroneId: {
          ...advanced,
          discoveryUrl: "https://next-discovery.example",
          relayUrl: "https://next-relay.example/",
        },
      },
    });
  });

  it("commits reconnect evidence, refuses stale completions and preserves node configuration", async () => {
    const { env, configure, load } = makeTestEnv();
    const initial = await idTarget();
    const advanced = await idTarget(2, 3);
    const config = await configure({
      gateway: { kind: "aurotrone-id", aurotroneId: initial },
      displayName: "Build node",
      commands: ["fixture.read"],
      installedAppsSharing: true,
    });
    const refresh = (target: NodeV1Target, expected = initial, nodeId = config.nodeId) =>
      refreshNodeHostAurotroneIdTarget({ env, nodeId, expected, target });
    await expect(refresh(advanced)).resolves.toEqual(advanced);
    await expect(refresh(initial)).rejects.toThrow("advanced during refresh");
    await expect(refresh(advanced, initial, "another-node")).rejects.toThrow(
      "configuration changed",
    );
    await expect(
      refresh(advanced, { ...initial, discoveryUrl: "https://other.example" }),
    ).rejects.toThrow("configuration changed");
    const staleBinding = {
      ...advanced,
      freshness: {
        auro_id: advanced.pin.auro_id,
        snapshot: { seq: 4, issued_at: WORLD_NOW, binding_seq: 3, k_gw: advanced.pin.k_gw! },
      },
    };
    await expect(refresh(staleBinding)).resolves.toEqual(staleBinding);
    await closeAurotroneStateDatabaseAsync();
    await expect(load()).resolves.toEqual({
      ...config,
      gateway: { kind: "aurotrone-id", aurotroneId: staleBinding },
    });
    await expect(refresh(advanced)).rejects.toThrow("advanced during refresh");
    await expect(load()).resolves.toMatchObject({ gateway: { aurotroneId: staleBinding } });
  });

  it("retains the strongest pin and both concurrent snapshot high-water facts before refusing", async () => {
    const { env, configure, load } = makeTestEnv();
    const initial = await idTarget(2, 5);
    initial.freshness = {
      auro_id: initial.pin.auro_id,
      snapshot: { seq: 5, issued_at: WORLD_NOW, binding_seq: 4, k_gw: initial.pin.k_gw! },
    };
    const config = await configure({ gateway: { kind: "aurotrone-id", aurotroneId: initial } });
    const candidate = await idTarget(3, 6);
    candidate.freshness = {
      auro_id: candidate.pin.auro_id,
      snapshot: { seq: 6, issued_at: WORLD_NOW, binding_seq: 1, k_gw: initial.pin.k_gw! },
    };
    await expect(
      refreshNodeHostAurotroneIdTarget({
        env,
        nodeId: config.nodeId,
        expected: initial,
        target: candidate,
      }),
    ).rejects.toThrow("advanced during refresh");
    await closeAurotroneStateDatabaseAsync();
    await expect(load()).resolves.toMatchObject({
      gateway: {
        aurotroneId: {
          pin: { binding_seq: 3 },
          evidence: candidate.evidence,
          freshness: {
            snapshot: { seq: 6, issued_at: WORLD_NOW, binding_seq: 4, k_gw: initial.pin.k_gw! },
          },
        },
      },
    });
  });

  it("persists complete snapshots, replaces endpoint fields and enables app sharing across reopen", async () => {
    const { env, stateDir, configure, load } = makeTestEnv();
    const expected = {
      version: 1,
      nodeId: "node-custom",
      displayName: "Build Node",
      installedAppsSharing: false,
      gateway: {
        host: "gateway.local",
        port: 18443,
        tls: true,
        tlsFingerprint: fixtureDigest,
        contextPath: "/aurotrone-gw",
        cloudflareAccess: {
          clientId: { source: "env", provider: "default", id: "CF_ACCESS_CLIENT_ID" },
          clientSecret: {
            source: "env",
            provider: "default",
            id: "CF_ACCESS_CLIENT_SECRET",
          },
        },
      },
    } satisfies NodeHostConfig;
    vi.spyOn(Date, "now").mockReturnValue(1_234);
    const configured = await configure({
      nodeId: expected.nodeId,
      displayName: expected.displayName,
      gateway: structuredClone(expected.gateway),
      fallbackDisplayName: "fallback",
    });
    expect(configured).toEqual(expected);
    expect(readConfigMachineStateWithMetadata(NODE_HOST_CONFIG_KEY, { env })?.updatedAtMs).toBe(
      1_234,
    );
    await closeAurotroneStateDatabaseAsync();
    await expect(load()).resolves.toEqual(configured);
    await expect(fs.stat(path.join(stateDir, "node.json"))).rejects.toMatchObject({
      code: "ENOENT",
    });

    vi.spyOn(Date, "now").mockReturnValue(1_235);
    const replaced = await configure({
      nodeId: "custom id with spaces inside",
      gateway: { host: "new.example", port: 18789, tls: false },
    });
    expect(replaced).toMatchObject({
      nodeId: "custom id with spaces inside",
      gateway: { host: "new.example", port: 18789, tls: false },
    });
    expect(replaced.gateway?.tlsFingerprint).toBeUndefined();
    expect(replaced.gateway?.contextPath).toBeUndefined();
    await expect(load()).resolves.toEqual(replaced);

    vi.spyOn(Date, "now").mockReturnValue(1_236);
    const enabled = await configure({ installedAppsSharing: true });
    expect(enabled.installedAppsSharing).toBe(true);
    await closeAurotroneStateDatabaseAsync();
    await expect(load()).resolves.toMatchObject({ installedAppsSharing: true });
  });

  it("normalizes command restrictions and preserves them across reopen and endpoint updates", async () => {
    const { configure, load } = makeTestEnv();
    await configure({ commands: [" fixture.read ", "fixture.list", "fixture.read"] });
    await closeAurotroneStateDatabaseAsync();
    await expect(load()).resolves.toMatchObject({
      commands: ["fixture.list", "fixture.read"],
    });
    await expect(configure({ gateway: { host: "new.example" } })).resolves.toMatchObject({
      commands: ["fixture.list", "fixture.read"],
    });
    await configure({ commands: [] });
    await closeAurotroneStateDatabaseAsync();
    await expect(load()).resolves.toMatchObject({ commands: [] });
  });

  it("removes a saved command allowlist durably when all commands are selected", async () => {
    vi.mocked(logInfo).mockClear();
    const { env, configure, load } = makeTestEnv();
    const restricted = await configure({ commands: ["fixture.read"] });
    const cleared = await configure({ allCommands: true });
    expect(cleared).not.toHaveProperty("commands");
    expect(cleared.nodeId).toBe(restricted.nodeId);
    await closeAurotroneStateDatabaseAsync();
    expect(readConfigMachineState(NODE_HOST_CONFIG_KEY, { env })).not.toHaveProperty("commands");
    await expect(load()).resolves.not.toHaveProperty("commands");
    await expect(configure()).resolves.not.toHaveProperty("commands");
    await configure({ allCommands: true });
    expect(logInfo).toHaveBeenCalledExactlyOnceWith(
      "node-host: cleared saved command allowlist; advertising the full default command surface",
    );
  });

  it.each([{ commands: "fixture.read" }, { commands: [""] }, { commands: [42] }])(
    "rejects corrupt command restrictions rather than exposing the full host: $commands",
    async ({ commands }) => {
      const { env } = makeTestEnv();
      writeConfigMachineState(
        NODE_HOST_CONFIG_KEY,
        { version: 1, nodeId: "node", commands },
        { env },
      );
      await expect(loadNodeHostConfig(env)).rejects.toThrow("invalid node-host commands");
    },
  );

  it("keeps the first committed implicit node id across processes", async ({ signal }) => {
    const { env, stateDir } = makeTestEnv();
    openAurotroneStateDatabase({ env });
    expect(readConfigMachineState(NODE_HOST_CONFIG_KEY, { env })).toBeUndefined();
    await closeAurotroneStateDatabaseAsync();
    const [first, second] = await fixture.run(() =>
      runConcurrentImplicitConfigures(stateDir, signal),
    );

    expect(["candidate-a", "candidate-b"]).toContain(first.nodeId);
    expect(second.nodeId).toBe(first.nodeId);
    expect(first.gateway).toBeUndefined();
    expect(second.gateway).toBeUndefined();
    await expect(loadNodeHostConfig(env)).resolves.toEqual(second);
  }, 30_000);

  it("loads a preview target without a Discovery origin for an explicit-origin rejoin, never to dial", async () => {
    const { env, configure, load } = makeTestEnv();
    const { discoveryUrl: _origin, ...legacy } = await idTarget(2, 3);
    writeConfigMachineState(
      NODE_HOST_CONFIG_KEY,
      { version: 1, nodeId: "preview-node", gateway: { kind: "aurotrone-id", aurotroneId: legacy } },
      { env },
    );
    const saved = (await load())?.gateway?.aurotroneId;
    expect(saved).toEqual(legacy);
    expect(() => dialableNodeHostAurotroneIdTarget(saved!)).toThrow(
      "re-join this node with a new link and --discovery-url",
    );
    const stronger = { ...(await idTarget(3, 4)), discoveryUrl: undefined };
    await expect(
      refreshNodeHostAurotroneIdTarget({
        env,
        nodeId: "preview-node",
        expected: saved!,
        target: stronger,
      }),
    ).resolves.toMatchObject({ pin: { binding_seq: 3 } });
    await configure({ gateway: { kind: "aurotrone-id", aurotroneId: await idTarget() } });
    await closeAurotroneStateDatabaseAsync();
    const rejoined = (await load())?.gateway?.aurotroneId;
    expect(rejoined).toMatchObject({
      pin: { binding_seq: 3 },
      discoveryUrl: "https://discovery.example",
      freshness: { snapshot: { seq: 4, binding_seq: 3 } },
    });
    expect(dialableNodeHostAurotroneIdTarget(rejoined!).discoveryUrl).toBe(
      "https://discovery.example",
    );
  });

  it("rejects corrupt canonical rows instead of rotating identity", async () => {
    const { env, configure, load } = makeTestEnv();
    writeConfigMachineState(NODE_HOST_CONFIG_KEY, { version: 2, nodeId: "stale-node" }, { env });

    await expect(load()).rejects.toThrow("unsupported version 2");
    await expect(configure()).rejects.toThrow("unsupported version 2");
  });

  it.each(["source", "claim", "dangling-source-symlink"] as const)(
    "blocks runtime while retired state remains: %s",
    async (kind) => {
      const { stateDir, configure, load } = makeTestEnv();
      const sourcePath = path.join(stateDir, "node.json");
      const claimPath = `${sourcePath}.doctor-importing`;
      if (kind === "source") {
        await fs.writeFile(sourcePath, "{}\n", "utf8");
      } else if (kind === "claim") {
        await fs.writeFile(claimPath, "{}\n", "utf8");
      } else {
        await fs.symlink(path.join(stateDir, "missing-node.json"), sourcePath);
      }

      await expect(load()).rejects.toThrow("aurotrone doctor --fix");
      await expect(configure()).rejects.toThrow("aurotrone doctor --fix");
    },
  );
  function seed(env: NodeJS.ProcessEnv) {
    vi.spyOn(Date, "now").mockReturnValue(1234);
    return configureNodeHost({
      env,
      nodeId: "fixture-node",
      displayName: "Fixture Node",
      fallbackDisplayName: "fallback",
      gateway: { host: "gateway.example", port: 18443, tls: true, contextPath: "/gateway" },
      commands: ["fixture.read", "fixture.list"],
      installedAppsSharing: true,
    });
  }

  async function withoutParentSql<T>(operation: () => Promise<T>): Promise<T> {
    requireNodeSqlite();
    const sql = observeMainThreadSql();
    try {
      const result = await operation();
      expect(sql.count()).toBe(0);
      return result;
    } finally {
      vi.restoreAllMocks();
    }
  }

  it.each(["cached", "fresh"] as const)("loads %s config without parent SQL", async (mode) => {
    expect(isMainThread).toBe(true);
    const { env } = makeTestEnv();
    const expected = await seed(env);
    const source = openAurotroneStateDatabase({ env });
    if (mode === "fresh") {
      await closeAurotroneStateDatabaseAsync();
    }
    expect(await withoutParentSql(() => loadNodeHostConfig(env))).toEqual(expected);
    expect(source.db.isOpen).toBe(mode === "cached");
  });

  it.each([false, true])("gates absent store reads on legacy=%s", async (legacy) => {
    const { env, stateDir: root, databasePath } = makeTestEnv();
    const execute = vi.spyOn(stateReads, "executeExistingAurotroneStateRead");
    if (legacy) {
      fsSync.writeFileSync(path.join(root, "node.json"), "{}\n");
      await expect(loadNodeHostConfig(env)).rejects.toThrow("aurotrone doctor --fix");
      expect(execute).not.toHaveBeenCalled();
    } else {
      expect(await loadNodeHostConfig(env)).toBeNull();
    }
    expect(fsSync.existsSync(databasePath)).toBe(false);
  });

  const validRow = '{"version":1,"nodeId":"fixture-node"}';
  it.each([
    ["{", 1, SyntaxError, /JSON/u],
    [validRow, -1, Error, /updated_at_ms must be a non-negative integer/u],
  ] as const)("preserves row errors (%s, %s)", async (json, time, kind, message) => {
    const { env } = makeTestEnv();
    vi.spyOn(stateReads, "executeExistingAurotroneStateRead").mockResolvedValue({
      ok: true,
      type: "nodeHost.config",
      sourceAdmitted: true,
      row: { value_json: json, updated_at_ms: time },
    });
    const failure = await loadNodeHostConfig(env).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(kind);
    expect(failure).toMatchObject({ message: expect.stringMatching(message) });
  });

  it("configures without host SQL and refreshes previously read configuration", async () => {
    const { env } = makeTestEnv();
    const initial = await seed(env);
    expect(await loadNodeHostConfig(env)).toEqual(initial);
    await withoutParentSql(async () => {
      const update = {
        displayName: "Updated Node",
        gateway: { host: "new.gateway.example", port: 19443, tls: true },
        commands: ["fixture.updated"],
      };
      vi.spyOn(Date, "now").mockReturnValue(5678);
      const configured = await configureNodeHost({
        ...update,
        env,
        fallbackDisplayName: "fallback",
      });
      expect(configured).toMatchObject({
        ...update,
        nodeId: initial.nodeId,
        installedAppsSharing: true,
      });
      expect(await loadNodeHostConfig(env)).toEqual(configured);
    });
  });
});
