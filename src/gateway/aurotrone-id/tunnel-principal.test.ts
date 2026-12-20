import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  formatIrohEndpointKey,
  randomBytes,
} from "../../../packages/aurotrone-id-protocol/src/index.js";
import {
  clearRuntimeConfigSnapshot,
  setRuntimeConfigSnapshot,
} from "../../config/runtime-snapshot.js";
import type { GatewayOperatorRoleDefinition } from "../../config/types.gateway.js";
import { authorizeWsControlUiGatewayConnect, authorizeHttpGatewayConnect } from "../auth.js";
import type { GatewayIngressAttribution } from "../ingress-attribution.js";
import { createAurotroneIdAuthority } from "./authority.js";
import { MEMBER_ROLE_PRESETS } from "./member-role-presets.test-support.js";
import { linkedAuro } from "./aurotrone-id.test-support.js";
import {
  operatorRecoveryPrincipalSchema,
  openAuroIdRecoveryPrincipalSchema,
} from "./tunnel-principal-schema.js";
import {
  isAurotroneIdTunnelPrincipalCurrent,
  isSameAurotroneIdTunnelPrincipal,
  prepareAurotroneIdTunnelPrincipal,
  resolveAurotroneIdTunnelPrincipal,
  setAurotroneIdTunnelPrincipalLookup,
  aurotroneIdTunnelRolePolicy,
  aurotroneIdTunnelUser,
  setAurotroneIdTunnelPrincipalResolver,
} from "./tunnel-principal.js";

beforeEach(() =>
  setRuntimeConfigSnapshot({ gateway: { roles: { definitions: MEMBER_ROLE_PRESETS } } }),
);

afterEach(() => {
  clearRuntimeConfigSnapshot();
  setAurotroneIdTunnelPrincipalResolver(undefined);
  setAurotroneIdTunnelPrincipalLookup(undefined);
});

function tunnelAttribution(peerKey: string): GatewayIngressAttribution {
  return {
    kind: "aurotrone-id-tunnel",
    peerKey,
    clientIp: "fd7a:115c:a1e0::1",
    rateLimit: { subject: { key: `aurotrone-id:${peerKey}` }, resetOnSuccess: true },
  };
}

describe("Aurotrone ID tunnel principals", () => {
  it("resolves owner devices, members with their role, and nothing else", async () => {
    const auro = await linkedAuro();
    const op = formatIrohEndpointKey(randomBytes(32));
    const viewer = formatIrohEndpointKey(randomBytes(32));
    for (const [account, role, key] of [
      ["acct-op", "operator", op],
      ["acct-view", "viewer", viewer],
    ] as const) {
      const add = await auro.sign({
        op: "add",
        account_id: account,
        role,
        peer_keys: [key],
        invite_id: null,
      });
      expect(await auro.authority.submit(add, "tunnel")).toMatchObject({ ok: true });
    }
    expect(await auro.authority.resolvePeer(auro.w1)).toMatchObject({
      kind: "owner",
      peerKey: auro.w1,
    });
    expect(await auro.authority.resolvePeer(op)).toMatchObject({
      kind: "member",
      peerKey: op,
      accountId: "acct-op",
      role: "operator",
    });
    expect(await auro.authority.resolvePeer(viewer)).toMatchObject({ role: "viewer" });

    const change = await auro.sign({ op: "set_role", account_id: "acct-view", role: "operator" });
    expect(await auro.authority.submit(change, "tunnel")).toMatchObject({
      ok: true,
      events: expect.arrayContaining([{ type: "disconnect", peer_keys: [viewer] }]),
    });
    expect(await auro.authority.resolvePeer(viewer)).toMatchObject({ role: "operator" });
    expect(
      await auro.authority.resolvePeer(formatIrohEndpointKey(randomBytes(32))),
    ).toBeUndefined();
    expect(await auro.authority.resolvePeer("not-a-key")).toBeUndefined();

    const remove = await auro.sign({ op: "remove", account_id: "acct-op" });
    expect(await auro.authority.submit(remove, "tunnel")).toMatchObject({ ok: true });
    expect(await auro.authority.resolvePeer(op)).toBeUndefined();
  });

  it("leaves member policy to profiles and owner devices uncapped", () => {
    const owner = { kind: "owner" as const, peerKey: "iroh:a" };
    const operator = {
      kind: "member" as const,
      peerKey: "iroh:b",
      accountId: "acct-op",
      role: "operator" as const,
    };
    const viewer = { ...operator, role: "viewer" as const };
    expect(aurotroneIdTunnelRolePolicy(owner)).toBeUndefined();
    expect(aurotroneIdTunnelUser(owner)).toBeUndefined();
    expect(aurotroneIdTunnelUser(operator)).toBe("aurotrone-id:acct-op");
    expect(aurotroneIdTunnelRolePolicy(operator)).toBeUndefined();
    expect(aurotroneIdTunnelRolePolicy(viewer)).toBeUndefined();
  });

  it("authenticates listed members independently of their role label", async () => {
    const principal = {
      kind: "member" as const,
      peerKey: `iroh:${"ab".repeat(32)}`,
      accountId: "acct-guest",
      role: "unconfigured-role",
      authority: { auroId: "auro", rootPub: "root", listedSeq: 1 },
    };
    setAurotroneIdTunnelPrincipalResolver(async () => principal);
    setAurotroneIdTunnelPrincipalLookup(() => principal);
    expect(aurotroneIdTunnelRolePolicy(principal)).toBeUndefined();
    expect(await resolveAurotroneIdTunnelPrincipal(principal.peerKey)).toEqual(principal);
    for (const authorize of [authorizeWsControlUiGatewayConnect, authorizeHttpGatewayConnect]) {
      expect(
        await authorize({
          auth: { mode: "token", token: "secret", allowTailscale: false },
          connectAuth: { token: "secret" },
          ingressAttribution: tunnelAttribution(principal.peerKey),
        }),
      ).toMatchObject({ ok: true });
    }
    expect(isAurotroneIdTunnelPrincipalCurrent(principal)).toBe(true);
    await expect(prepareAurotroneIdTunnelPrincipal(principal)).resolves.toBeUndefined();
  });

  it("retains opaque role labels in admitted device recovery records", async () => {
    const principal = {
      kind: "member",
      peerKey: `iroh:${"ab".repeat(32)}`,
      accountId: "acct-guest",
      role: "unconfigured-role",
      authority: { auroId: "auro", rootPub: "root", listedSeq: 1 },
    };
    expect(openAuroIdRecoveryPrincipalSchema.parse(principal)).toEqual(principal);
    for (const role of ["", "Guest", "2guest", "a".repeat(65), "guest\n"]) {
      expect(openAuroIdRecoveryPrincipalSchema.safeParse({ ...principal, role }).success).toBe(
        false,
      );
    }
    const auro = await linkedAuro();
    const peer = formatIrohEndpointKey(randomBytes(32));
    expect(
      await auro.authority.submit(
        await auro.sign({
          op: "add",
          account_id: "acct-guest",
          role: "unconfigured-role",
          peer_keys: [peer],
          invite_id: null,
        }),
        "tunnel",
      ),
    ).toMatchObject({ ok: true });
    const reloaded = createAurotroneIdAuthority(auro.store);
    await reloaded.load();
    setAurotroneIdTunnelPrincipalResolver((key) => reloaded.resolvePeer(key));
    setAurotroneIdTunnelPrincipalLookup((key) => reloaded.currentPeer(key));
    expect(reloaded.currentPeer(peer)).toMatchObject({ kind: "member", role: "unconfigured-role" });
    expect(await resolveAurotroneIdTunnelPrincipal(peer)).toMatchObject({ kind: "member" });
    const stored = openAuroIdRecoveryPrincipalSchema.parse(reloaded.currentPeer(peer));
    expect(isAurotroneIdTunnelPrincipalCurrent(stored)).toBe(true);
    await expect(prepareAurotroneIdTunnelPrincipal(stored)).resolves.toBeUndefined();
  });

  it("authenticates admitted tunnel peers as trusted-proxy principals in token mode", async () => {
    const auth = { mode: "token" as const, token: "secret", allowTailscale: false };
    const owner = `iroh:${"1a".repeat(32)}`;
    const member = `iroh:${"1b".repeat(32)}`;
    expect(
      await authorizeHttpGatewayConnect({ auth, ingressAttribution: tunnelAttribution(owner) }),
    ).toMatchObject({ ok: false, reason: "aurotrone_id_not_admitted" });

    setAurotroneIdTunnelPrincipalResolver(async (peerKey) =>
      peerKey === owner
        ? { kind: "owner", peerKey }
        : peerKey === member
          ? { kind: "member", peerKey, accountId: "acct-m", role: "viewer" }
          : undefined,
    );
    expect(
      await authorizeHttpGatewayConnect({ auth, ingressAttribution: tunnelAttribution(owner) }),
    ).toEqual({ ok: true, method: "trusted-proxy", aurotroneId: { kind: "owner", peerKey: owner } });
    expect(
      await authorizeHttpGatewayConnect({ auth, ingressAttribution: tunnelAttribution(member) }),
    ).toMatchObject({ ok: true, method: "trusted-proxy", user: "aurotrone-id:acct-m" });
    expect(
      await authorizeHttpGatewayConnect({
        auth,
        connectAuth: { token: "secret" },
        ingressAttribution: tunnelAttribution(`iroh:${"1c".repeat(32)}`),
      }),
    ).toEqual({ ok: false, reason: "aurotrone_id_not_admitted" });
    expect(
      await authorizeHttpGatewayConnect({
        auth,
        connectAuth: { token: "secret" },
        ingressAttribution: {
          kind: "direct-local",
          clientIp: "127.0.0.1",
          rateLimit: { subject: { key: "127.0.0.1" }, resetOnSuccess: true },
        },
      }),
    ).toEqual({ ok: true, method: "token" });
  });
});

it("retains the original signed listing across authority reload, not a later approval of the same peer", async () => {
  const auro = await linkedAuro();
  const peer = formatIrohEndpointKey(randomBytes(32));
  const add = () =>
    auro.sign({
      op: "add",
      account_id: "acct-durable",
      role: "operator",
      peer_keys: [peer],
      invite_id: null,
    });
  expect(await auro.authority.submit(await add(), "tunnel")).toMatchObject({ ok: true });
  const admitted = openAuroIdRecoveryPrincipalSchema.parse(await auro.authority.resolvePeer(peer));
  const owner = openAuroIdRecoveryPrincipalSchema.parse(await auro.authority.resolvePeer(auro.w1));
  const reloaded = createAurotroneIdAuthority(auro.store);
  await reloaded.load();
  setAurotroneIdTunnelPrincipalLookup((key) => reloaded.currentPeer(key));
  const serialized = JSON.stringify(admitted);
  expect(isAurotroneIdTunnelPrincipalCurrent(JSON.parse(serialized))).toBe(true);
  expect(isAurotroneIdTunnelPrincipalCurrent(owner)).toBe(true);
  const remove = await auro.sign({ op: "remove", account_id: "acct-durable" });
  expect(await auro.authority.submit(remove, "tunnel")).toMatchObject({ ok: true });
  expect(await auro.authority.submit(await add(), "tunnel")).toMatchObject({ ok: true });
  setAurotroneIdTunnelPrincipalLookup((key) => auro.authority.currentPeer(key));
  expect(isAurotroneIdTunnelPrincipalCurrent(admitted)).toBe(false);
  expect(isAurotroneIdTunnelPrincipalCurrent(owner)).toBe(true);
});

it("does not use edited or deleted role labels as device authority", async () => {
  const principal = {
    kind: "member" as const,
    peerKey: "iroh:custom",
    accountId: "custom",
    role: "guest",
  };
  setAurotroneIdTunnelPrincipalResolver(async () => principal);
  setAurotroneIdTunnelPrincipalLookup(() => principal);
  const policy: GatewayOperatorRoleDefinition = {
    sessions: { others: "none" as const },
    agents: ["research"],
    scopes: ["operator.admin"],
  };
  setRuntimeConfigSnapshot({
    gateway: { roles: { definitions: { guest: policy, operator: policy } } },
  });
  expect(await resolveAurotroneIdTunnelPrincipal(principal.peerKey)).toEqual(principal);
  expect(aurotroneIdTunnelRolePolicy(principal)).toBeUndefined();
  expect(aurotroneIdTunnelRolePolicy({ ...principal, role: "operator" })).toBeUndefined();
  expect(isAurotroneIdTunnelPrincipalCurrent(principal)).toBe(true);
  setRuntimeConfigSnapshot({ gateway: { roles: { definitions: { operator: policy } } } });
  expect(await resolveAurotroneIdTunnelPrincipal(principal.peerKey)).toEqual(principal);
  expect(isAurotroneIdTunnelPrincipalCurrent(principal)).toBe(true);
});

it("requires an independently current peer, generation and grant for v2 operator recovery", () => {
  const authority = { v: 2, auroId: "auro", generation: "g1", grantId: "grant-a" } as const;
  const principal = {
    kind: "member",
    accountId: "member",
    role: "operator",
    peerKey: `iroh:${"12".repeat(32)}`,
    authority,
  } as const;
  const saved = operatorRecoveryPrincipalSchema.parse(principal);
  expect(openAuroIdRecoveryPrincipalSchema.safeParse(principal).success).toBe(false);
  expect(isAurotroneIdTunnelPrincipalCurrent(saved)).toBe(false);
  setAurotroneIdTunnelPrincipalLookup(() => principal);
  expect(isAurotroneIdTunnelPrincipalCurrent(saved)).toBe(true);
  expect(isAurotroneIdTunnelPrincipalCurrent({ ...principal, authority: undefined })).toBe(false);
  for (const other of [
    { ...principal, authority: { ...authority, generation: "g2" } },
    { ...principal, authority: { ...authority, grantId: "grant-b" } },
    { ...principal, authority: { ...authority, auroId: "other" } },
    { ...principal, authority: { auroId: "auro", rootPub: "g1", listedSeq: 1 } },
    { ...principal, accountId: "other" },
    { ...principal, peerKey: `iroh:${"34".repeat(32)}` },
  ]) {
    expect(isSameAurotroneIdTunnelPrincipal(saved, other)).toBe(false);
    setAurotroneIdTunnelPrincipalLookup(() => other);
    expect(isAurotroneIdTunnelPrincipalCurrent(saved)).toBe(false);
  }
});

it("keeps unversioned root listings bounded and rejects ambiguous v2 operator identities", () => {
  const owner = { kind: "owner", peerKey: `iroh:${"12".repeat(32)}` };
  const grant = { auroId: "auro", generation: "g1", grantId: "grant" };
  for (const authority of [
    grant,
    { ...grant, v: 1 },
    { ...grant, v: 2, rootPub: "g1" },
    { ...grant, v: 2, listedSeq: 1 },
    { ...grant, v: 2, generation: " " },
    { ...grant, v: 2, grantId: "" },
    { ...grant, v: 2, generation: "g".repeat(257) },
    { v: 2, auroId: "auro", generation: "g1" },
    { auroId: "auro", rootPub: "k".repeat(257), listedSeq: 1 },
  ]) {
    expect(operatorRecoveryPrincipalSchema.safeParse({ ...owner, authority }).success).toBe(false);
  }
  expect(
    operatorRecoveryPrincipalSchema.safeParse({
      ...owner,
      kind: "node",
      authority: { ...grant, v: 2 },
    }).success,
  ).toBe(false);
});
