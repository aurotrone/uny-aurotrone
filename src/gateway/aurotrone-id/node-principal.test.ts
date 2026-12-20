import { afterEach, expect, it, vi } from "vitest";
import { createAurotroneIdAuthority } from "./authority.js";
import { linkedAuro, nowSeconds } from "./aurotrone-id.test-support.js";
import { createTunnelPrincipalPublisher } from "./service-tunnel-principals.js";
import { openAuroIdRecoveryPrincipalSchema } from "./tunnel-principal-schema.js";
import {
  isAurotroneIdTunnelPrincipalCurrent,
  isSameAurotroneIdTunnelPrincipal,
  aurotroneIdTunnelRolePolicy,
  aurotroneIdTunnelUser,
  recordAurotroneIdTunnelActivity,
} from "./tunnel-principal.js";

afterEach(() => vi.restoreAllMocks());

it("resolves a node separately, refreshes authenticated activity, and invalidates its original listing", async () => {
  const auro = await linkedAuro();
  const peerKey = `iroh:${"a7".repeat(32)}` as const;
  const record = auro.authority.current()!;
  const state = record.authority!;
  const seen = nowSeconds();
  await auro.store.write({
    ...record,
    authority: {
      ...state,
      nodes: {
        [peerKey]: {
          label: "node",
          listed_seq: state.seq,
          added_by: "root",
          last_seen: seen,
          invite_id: "c1".repeat(16),
          description: {
            display_name: "node",
            platform: "linux",
            commands: ["system.run"],
            caps: [],
          },
        },
      },
    },
  });
  const authority = createAurotroneIdAuthority(auro.store);
  await authority.load();
  const publisher = createTunnelPrincipalPublisher({
    authority: async () => authority,
    current: () => authority,
    scheduledOwner: () => undefined,
    enabled: () => true,
    status: () => ({ state: "off" }),
    warn: () => {},
  });
  publisher.publish();
  try {
    const principal = openAuroIdRecoveryPrincipalSchema.parse(await authority.resolvePeer(peerKey));
    expect(principal.kind).toBe("node");
    expect(aurotroneIdTunnelUser(principal)).toBeUndefined();
    expect(aurotroneIdTunnelRolePolicy(principal)?.scopes).toEqual([]);
    expect((await authority.admittedPeerKeys()).admitted).toContain(peerKey);
    expect(isAurotroneIdTunnelPrincipalCurrent(principal)).toBe(true);
    vi.spyOn(Date, "now").mockReturnValue((seen + 3601) * 1000);
    const changed = new Promise<void>((resolve) => {
      const stop = authority.onPeopleChanged(() => {
        stop();
        resolve();
      });
    });
    recordAurotroneIdTunnelActivity(principal);
    await changed;
    expect(authority.current()?.authority?.nodes[peerKey]?.last_seen).toBe(seen + 3601);
    const remove = await auro.sign({ op: "remove_node", peer_key: peerKey });
    expect(await authority.submit(remove, "tunnel")).toMatchObject({
      ok: true,
      events: expect.arrayContaining([{ type: "remove_node_pairings", peer_keys: [peerKey] }]),
    });
    expect(isAurotroneIdTunnelPrincipalCurrent(principal)).toBe(false);
    recordAurotroneIdTunnelActivity(principal);
    expect(authority.current()?.authority?.nodes[peerKey]).toBeUndefined();
  } finally {
    publisher.stop();
  }
});

it("matches a retained node principal only under the same listing", () => {
  const authority = { auroId: "auro", rootPub: "root", listedSeq: 4 };
  const node = { kind: "node" as const, peerKey: `iroh:${"a8".repeat(32)}`, authority };
  expect(isSameAurotroneIdTunnelPrincipal(node, { ...node, authority: { ...authority } })).toBe(
    true,
  );
  expect(
    isSameAurotroneIdTunnelPrincipal(node, { ...node, authority: { ...authority, listedSeq: 5 } }),
  ).toBe(false);
  expect(isSameAurotroneIdTunnelPrincipal(node, { ...node, kind: "owner" })).toBe(false);
});
