import { afterEach, assert, beforeEach, describe, expect, it, vi } from "vitest";
import {
  formatEd25519PublicKey,
  formatIrohEndpointKey,
  generateEd25519Signer,
  OWNER_CAPABILITIES,
  randomBytes,
  signStatement,
  type OwnerDeviceNode,
  type StatementSigner,
} from "../../../packages/aurotrone-id-protocol/src/index.js";
import {
  clearRuntimeConfigSnapshot,
  setRuntimeConfigSnapshot,
} from "../../config/runtime-snapshot.js";
import { createAurotroneIdAuthority } from "./authority.js";
import { MEMBER_ROLE_PRESETS } from "./member-role-presets.test-support.js";
import {
  linkedAuro,
  nowSeconds,
  serviceFor,
  TEST_K_SRV,
  type LinkedAuro,
} from "./aurotrone-id.test-support.js";
import { createAurotroneIdService, type AurotroneIdEffects } from "./service.js";
import {
  isAurotroneIdTunnelPrincipalCurrent,
  onAurotroneIdTunnelPrincipalsChanged,
  prepareAurotroneIdTunnelPrincipal,
} from "./tunnel-principal.js";

const runtime = vi.hoisted(() => ({ push: vi.fn(), start: vi.fn() }));
// mock-isolation: the native tunnel runtime and Discovery mailbox loop stay out of these service tests.
vi.mock("./tunnel-runtime.js", () => ({
  startTunnelRuntime: async (params: { settings: unknown }) => {
    runtime.start();
    return {
      settings: params.settings,
      supervisor: { status: () => ({ state: "running", endpointKey: TEST_K_SRV }) },
      pushMembership: runtime.push,
      stop: async () => {},
    };
  },
}));

const START = Date.UTC(2026, 9, 31, 12, 0, 0);

async function ownerCert(
  issuer: StatementSigner,
  window: { issued_at?: number; expires_at: number | null },
) {
  const device = await generateEd25519Signer();
  const peerKey = formatIrohEndpointKey(randomBytes(32));
  const cert = await signStatement(
    "OwnerDeviceCert",
    {
      device_pub: formatEd25519PublicKey(device.publicKey),
      peer_keys: [peerKey],
      label: "laptop",
      scope: "owner",
      caps: [...OWNER_CAPABILITIES],
      issued_at: nowSeconds(),
      root_epoch: 1,
      ...window,
    },
    issuer,
  );
  return { device, peerKey, cert };
}

async function enroll(
  auro: LinkedAuro,
  issuer: { signer: StatementSigner },
  window: { issued_at?: number; expires_at: number | null },
  node?: OwnerDeviceNode,
) {
  const added = await ownerCert(issuer.signer, window);
  const seq = ((await auro.authority.load())?.authority?.seq ?? 0) + 1;
  const change = await signStatement(
    "MembershipChange",
    {
      auro_id: auro.auroId,
      seq,
      target: { op: "add_owner_device", cert: added.cert, ...(node ? { node } : {}) },
      issued_at: nowSeconds(),
    },
    issuer.signer,
  );
  return { ...added, change };
}

async function settle(check: () => boolean) {
  for (let i = 0; i < 500 && !check(); i += 1) {
    await new Promise<void>((resolve) => {
      setImmediate(resolve);
    });
  }
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"], now: START });
  runtime.push.mockClear();
  runtime.start.mockReset();
});

afterEach(() => {
  vi.useRealTimers();
  clearRuntimeConfigSnapshot();
});

describe("owner certificate expiry at the Gateway", () => {
  it("stops treating a device as owner once its certificate expires", async () => {
    const auro = await linkedAuro();
    const d1 = { signer: auro.device };
    const d2 = await enroll(auro, d1, { expires_at: nowSeconds() + 60 });
    expect(await auro.authority.submit(d2.change, "tunnel")).toMatchObject({ ok: true });
    expect(await auro.authority.resolvePeer(d2.peerKey)).toMatchObject({
      kind: "owner",
      peerKey: d2.peerKey,
    });
    vi.setSystemTime(START + 60_000);
    expect(await auro.authority.resolvePeer(d2.peerKey)).toBeUndefined();
    expect(await auro.authority.ownerView(d2.peerKey)).toBeUndefined();
    expect((await auro.authority.admittedPeerKeys()).admitted).toEqual([auro.w1]);
    expect(await auro.authority.resolvePeer(auro.w1)).toMatchObject({ kind: "owner" });
  });

  it("keeps a device whose approver's certificate expired", async () => {
    const auro = await linkedAuro();
    const d2 = await enroll(
      auro,
      { signer: auro.device },
      {
        expires_at: nowSeconds() + 60,
      },
    );
    expect(await auro.authority.submit(d2.change, "tunnel")).toMatchObject({ ok: true });
    const d3 = await enroll(auro, { signer: d2.device }, { expires_at: null });
    expect(await auro.authority.submit(d3.change, "tunnel")).toMatchObject({ ok: true });
    expect(await auro.authority.resolvePeer(d3.peerKey)).toMatchObject({ kind: "owner" });
    vi.setSystemTime(START + 60_000);
    expect(await auro.authority.resolvePeer(d2.peerKey)).toBeUndefined();
    expect(await auro.authority.resolvePeer(d3.peerKey)).toMatchObject({ kind: "owner" });
  });

  it.each([
    ["expired", { expires_at: Math.floor(START / 1000) - 1 }],
    ["not_yet_valid", { issued_at: Math.floor(START / 1000) + 3600, expires_at: null }],
  ] as const)("refuses to enroll an owner certificate that is %s", async (code, window) => {
    const auro = await linkedAuro();
    const added = await enroll(auro, { signer: auro.device }, window);
    expect(await auro.authority.submit(added.change, "tunnel")).toMatchObject({ ok: false, code });
    expect(await auro.authority.resolvePeer(added.peerKey)).toBeUndefined();
  });

  it("expires an owner device and its bound node, including connections, pairings and listings", async () => {
    const auro = await linkedAuro();
    const effects: AurotroneIdEffects = {
      captureConnections: vi.fn((keys: readonly string[]) => keys.map((key) => `conn-${key}`)),
      cancelRuns: vi.fn(async () => 0),
      closeConnections: vi.fn(),
      removeNodePairings: vi.fn(async () => {}),
      revokeDeviceTokens: vi.fn(async (tokens) => [...tokens]),
    };
    const service = createAurotroneIdService({
      getConfig: () => ({ enabled: true, relayUrl: "https://relay.example.test" }),
      getStateDir: () => auro.stateDir,
      getGatewayServer: () => undefined,
      log: { info: vi.fn(), warn: vi.fn() },
      createAuthority: async () => auro.authority,
    });
    service.bindEffects(async () => effects);
    await service.reconcileRuntimePolicy();
    const peopleChanged = vi.fn();
    const stopPeopleChanges = service.onPeopleChanged(peopleChanged);
    try {
      const nodePeerKey = formatIrohEndpointKey(randomBytes(32));
      const d2 = await enroll(
        auro,
        { signer: auro.device },
        {
          expires_at: nowSeconds() + 60,
        },
        {
          peer_key: nodePeerKey,
          label: "Laptop node",
          description: {
            display_name: "Laptop node",
            platform: "macos",
            commands: ["system.run"],
            caps: ["system"],
          },
        },
      );
      expect(await service.submitStatement("tunnel", d2.change)).toMatchObject({ ok: true });
      const principal = await auro.authority.resolvePeer(nodePeerKey);
      assert(principal?.kind === "node" && principal.authority);
      const listing = { peerKey: nodePeerKey, authority: principal.authority };
      expect(auro.authority.isCurrentNodeListing(listing)).toBe(true);
      await auro.authority.bindToken("laptop-node", "node", nodePeerKey);
      expect(runtime.push).toHaveBeenLastCalledWith(
        2,
        [auro.w1, d2.peerKey, nodePeerKey].toSorted(),
      );
      expect(effects.closeConnections).not.toHaveBeenCalled();
      peopleChanged.mockClear();

      await vi.advanceTimersByTimeAsync(59_000);
      expect(effects.closeConnections).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1_000);
      await settle(() => vi.mocked(effects.removeNodePairings!).mock.calls.length > 0);

      const expired = [d2.peerKey, nodePeerKey].toSorted();
      expect(effects.captureConnections).toHaveBeenCalledWith(expired);
      expect(effects.closeConnections).toHaveBeenCalledWith(expired.map((key) => `conn-${key}`));
      expect(effects.removeNodePairings).toHaveBeenCalledWith(expired);
      expect(effects.revokeDeviceTokens).toHaveBeenCalledWith([
        { deviceId: "laptop-node", role: "node", peerKey: nodePeerKey },
      ]);
      expect(await auro.authority.resolvePeer(nodePeerKey)).toBeUndefined();
      expect(auro.authority.isCurrentNodeListing(listing)).toBe(false);
      expect((await auro.authority.ownerView(auro.w1))?.nodes).toEqual([]);
      expect((await service.linkStatus()).nodes).toEqual([]);
      expect(await createAurotroneIdAuthority(auro.store).resolvePeer(nodePeerKey)).toBeUndefined();
      expect(runtime.push).toHaveBeenLastCalledWith(2, [auro.w1]);
      expect(peopleChanged).toHaveBeenCalledOnce();
    } finally {
      stopPeopleChanges();
      await service.stop();
    }
  });

  it("drops an owner device unused past the configured window, keeping the devices it approved", async () => {
    const auro = await linkedAuro();
    const d2 = await enroll(auro, { signer: auro.device }, { expires_at: null });
    expect(await auro.authority.submit(d2.change, "tunnel")).toMatchObject({ ok: true });
    const effects: AurotroneIdEffects = {
      captureConnections: vi.fn((keys: readonly string[]) => keys.map((key) => `conn-${key}`)),
      cancelRuns: vi.fn(async () => 0),
      closeConnections: vi.fn(),
      revokeDeviceTokens: vi.fn(async (tokens) => [...tokens]),
    };
    const service = createAurotroneIdService({
      getConfig: () => ({
        enabled: true,
        relayUrl: "https://relay.example.test",
        ownerDeviceInactivityDays: 1,
      }),
      getStateDir: () => auro.stateDir,
      getGatewayServer: () => undefined,
      log: { info: vi.fn(), warn: vi.fn() },
      createAuthority: async () => auro.authority,
    });
    service.bindEffects(async () => effects);
    await service.reconcileRuntimePolicy();
    try {
      await vi.advanceTimersByTimeAsync(12 * 3600_000);
      await auro.authority.recordSeen(d2.peerKey);
      await vi.advanceTimersByTimeAsync(12 * 3600_000 + 2_000);
      await settle(() => vi.mocked(effects.closeConnections).mock.calls.length > 0);
      expect(effects.captureConnections).toHaveBeenCalledWith([auro.w1]);
      expect(await auro.authority.resolvePeer(auro.w1)).toBeUndefined();
      expect(await auro.authority.resolvePeer(d2.peerKey)).toMatchObject({ kind: "owner" });
      expect(runtime.push).toHaveBeenLastCalledWith(2, [d2.peerKey]);
    } finally {
      await service.stop();
    }
  });

  it.each(["unconfigured", "failed"] as const)(
    "expires recovered owner and member sources once while remote access is %s",
    async (remoteState) => {
      setRuntimeConfigSnapshot({
        gateway: {
          roles: { definitions: { operator: structuredClone(MEMBER_ROLE_PRESETS.operator) } },
        },
      });
      const auro = await linkedAuro();
      const memberKey = formatIrohEndpointKey(randomBytes(32));
      const add = await auro.sign({
        op: "add",
        account_id: "member",
        role: "operator",
        peer_keys: [memberKey],
        invite_id: null,
      });
      expect(await auro.authority.submit(add, "tunnel")).toMatchObject({ ok: true });
      const ownerSource = (await auro.authority.resolvePeer(auro.w1))!;
      const memberSource = (await auro.authority.resolvePeer(memberKey))!;
      const { service, effects } = serviceFor(
        createAurotroneIdAuthority(auro.store),
        {
          enabled: true,
          ownerDeviceInactivityDays: 1,
          memberDeviceInactivityDays: 2,
          ...(remoteState === "failed" ? { relayUrl: "https://relay.example.test" } : {}),
        },
        auro.stateDir,
      );
      runtime.start.mockImplementation(() => {
        throw new Error("relay unavailable");
      });
      const peopleChanged = vi.fn();
      const sourceChanged = vi.fn();
      let stopSources = () => {};
      const stopPeople = service.onPeopleChanged(peopleChanged);
      try {
        await prepareAurotroneIdTunnelPrincipal(ownerSource);
        await prepareAurotroneIdTunnelPrincipal(memberSource);
        await service.reconcileRuntimePolicy();
        expect(service.status()).toMatchObject({ state: remoteState });
        expect(runtime.start).toHaveBeenCalledTimes(remoteState === "failed" ? 1 : 0);
        expect(isAurotroneIdTunnelPrincipalCurrent(ownerSource)).toBe(true);
        expect(isAurotroneIdTunnelPrincipalCurrent(memberSource)).toBe(true);
        stopSources = onAurotroneIdTunnelPrincipalsChanged(sourceChanged);

        await vi.advanceTimersByTimeAsync(86_400_000);
        expect(effects.closeConnections).not.toHaveBeenCalled();
        expect(isAurotroneIdTunnelPrincipalCurrent(ownerSource)).toBe(true);
        await vi.advanceTimersByTimeAsync(1_000);
        await settle(() => vi.mocked(effects.closeConnections).mock.calls.length === 1);
        expect(effects.captureConnections).toHaveBeenNthCalledWith(1, [auro.w1]);
        expect(isAurotroneIdTunnelPrincipalCurrent(ownerSource)).toBe(false);
        expect(isAurotroneIdTunnelPrincipalCurrent(memberSource)).toBe(true);
        expect(peopleChanged).toHaveBeenCalledOnce();
        expect(sourceChanged).toHaveBeenCalledOnce();

        await vi.advanceTimersByTimeAsync(86_400_000);
        await settle(() => vi.mocked(effects.closeConnections).mock.calls.length === 2);
        expect(effects.captureConnections).toHaveBeenNthCalledWith(2, [memberKey]);
        expect(isAurotroneIdTunnelPrincipalCurrent(memberSource)).toBe(false);
        expect(peopleChanged).toHaveBeenCalledTimes(2);
        expect(sourceChanged).toHaveBeenCalledTimes(2);
        expect(runtime.push).not.toHaveBeenCalled();
      } finally {
        stopPeople();
        stopSources();
        await service.stop();
      }
      expect(vi.getTimerCount()).toBe(0);
    },
  );

  it.each(["disabled", "stopped"] as const)("ends local expiry upkeep when %s", async (ending) => {
    const auro = await linkedAuro();
    const source = (await auro.authority.resolvePeer(auro.w1))!;
    const config = { enabled: true, ownerDeviceInactivityDays: 1 };
    const { service, effects } = serviceFor(auro.authority, config);
    try {
      await prepareAurotroneIdTunnelPrincipal(source);
      expect(vi.getTimerCount()).toBeGreaterThan(0);
      if (ending === "disabled") {
        config.enabled = false;
        await service.reconcileRuntimePolicy();
      } else {
        await service.stop();
      }
      expect(vi.getTimerCount()).toBe(0);
      await vi.advanceTimersByTimeAsync(86_401_000);
      expect(effects.closeConnections).not.toHaveBeenCalled();
      expect(auro.authority.currentPeer(auro.w1)).toEqual(source);
      expect(isAurotroneIdTunnelPrincipalCurrent(source)).toBe(false);
    } finally {
      await service.stop();
    }
  });
});
