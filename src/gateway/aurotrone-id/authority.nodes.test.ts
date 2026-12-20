import http from "node:http";
import { afterEach, assert, describe, expect, it, vi } from "vitest";
import {
  bytesToHex,
  bytesToBase64url,
  computeNodeRedemptionProof,
  deriveInviteProofKey,
  formatIrohEndpointKey,
  generateEd25519Signer,
  generateInviteSecret,
  inviteSecretHash,
  nodeVerificationCode,
  PENDING_REDEMPTION_TTL_SECONDS,
  signStatement,
  type MembershipTarget,
  type StatementSigner,
} from "../../../packages/aurotrone-id-protocol/src/index.js";
import { reserveTestPortListener } from "../../test-utils/port-claims.js";
import { VERSION } from "../../version.js";
import { aurotroneIdHandlers } from "../server-methods/aurotrone-id.js";
import type { GatewayRequestHandlerOptions } from "../server-methods/types.js";
import { createAurotroneIdAuthority } from "./authority.js";
import type { StoredAuro } from "./auro-store.js";
import { applyMailboxMessage } from "./mailbox-reader.js";
import { linkedAuro, nowSeconds, serviceFor } from "./aurotrone-id.test-support.js";
import { createAurotroneIdService } from "./service.js";

async function nodeInvite() {
  const auro = await linkedAuro();
  const stored = auro.authority.current()!;
  const { nodes: _nodes, node_invites: _invites, ...legacy } = stored.authority!;
  await auro.store.write({ ...stored, authority: legacy } as StoredAuro);
  auro.authority = createAurotroneIdAuthority(auro.store);
  auro.sign = async (target: MembershipTarget, signer?: StatementSigner) =>
    signStatement(
      "MembershipChange",
      {
        auro_id: auro.auroId,
        seq: (await auro.authority.load())!.authority!.seq + 1,
        target,
        issued_at: nowSeconds(),
      },
      signer ?? auro.device,
    );
  const { invite_id, secret } = generateInviteSecret();
  const proofKey = await deriveInviteProofKey(secret);
  const cap = await signStatement(
    "NodeInviteCap",
    {
      auro_id: auro.auroId,
      invite_id,
      label: "Office node",
      created_at: nowSeconds(),
      expires_at: nowSeconds() + 600,
      secret_hash: await inviteSecretHash(proofKey),
    },
    auro.device,
  );
  const signer = await generateEd25519Signer();
  const peerKey = formatIrohEndpointKey(signer.publicKey);
  const parts = { auro_id: auro.auroId, invite_id, peer_key: peerKey };
  const redemption = await signStatement(
    "NodeRedemption",
    {
      ...parts,
      description: {
        display_name: "Office node",
        platform: "linux",
        commands: ["system.run"],
        caps: ["system"],
      },
      proof: await computeNodeRedemptionProof(proofKey, parts),
      requested_at: nowSeconds(),
    },
    signer,
  );
  const approve = () =>
    auro.sign({ op: "add_node", peer_key: peerKey, label: "Office node", invite_id });
  return { auro, cap, proofKey, peerKey, redemption, approve, inviteId: invite_id };
}

describe("accountless node authority", () => {
  afterEach(() => vi.useRealTimers());

  it("registers through RPC and restricts the node-invites HTTP route to owner devices", async () => {
    const { auro, cap, proofKey, redemption, approve, peerKey } = await nodeInvite();
    const { service } = serviceFor(auro.authority);
    const respond = vi.fn();
    await aurotroneIdHandlers["aurotroneId.authority"]!({
      params: { action: "register_node_invite", cap, proofKey: bytesToBase64url(proofKey) },
      client: { internal: { isLocalClient: true } },
      context: {
        aurotroneIdService: service,
        getRuntimeConfig: () => ({
          gateway: {
            aurotroneId: { enabled: true, discoveryUrl: "https://directory.example.test" },
          },
        }),
      },
      respond,
    } as unknown as GatewayRequestHandlerOptions);
    expect(respond).toHaveBeenCalledWith(
      true,
      expect.objectContaining({
        status: "applied",
        discoveryUrl: "https://directory.example.test",
        version: VERSION,
      }),
    );
    await auro.authority.redeemNode(redemption);
    const pending = await service.linkStatus();
    expect(pending.nodeInvites?.[0]?.pending).toMatchObject({
      peerKey,
      description: redemption.body.description,
      verificationCode: await nodeVerificationCode(redemption.body),
    });
    await service.submitStatement("tunnel", await approve());
    expect((await service.linkStatus()).nodes?.[0]).toMatchObject({
      peerKey,
      description: redemption.body.description,
    });
    const nextCap = await signStatement(
      "NodeInviteCap",
      { ...cap.body, invite_id: "f".repeat(32) },
      auro.device,
    );
    const reservation = await reserveTestPortListener({
      offsets: [0],
      createListener: () =>
        http.createServer((req, res) => {
          void service.serveTunnelApi(req, res, String(req.headers["x-test-peer"]));
        }),
    });
    try {
      const post = (peer: string) =>
        fetch(`http://127.0.0.1:${reservation.claim.port}/_aurotrone-id/v1/node-invites`, {
          method: "POST",
          headers: { "x-test-peer": peer, "content-type": "application/json" },
          body: JSON.stringify({ cap: nextCap, proof_key: bytesToBase64url(proofKey) }),
        });
      const denied = await post(peerKey);
      expect(denied.status).toBe(403);
      expect(await denied.json()).toMatchObject({ error: { code: "not_owner_device" } });
      const accepted = await post(auro.w1);
      expect(accepted.status).toBe(200);
      expect(await accepted.json()).toMatchObject({ status: "applied" });
    } finally {
      await reservation.releaseListener();
      await reservation.claim.release();
      await service.stop();
    }
  });

  it("dispatches node mail separately, persists pending, admits only owner-approved nodes and removes them", async () => {
    const { auro, cap, proofKey, peerKey, redemption, approve, inviteId } = await nodeInvite();
    expect(await auro.authority.registerNodeInvite({ cap, proofKey }, "tunnel")).toMatchObject({
      ok: true,
    });
    const { service, effects } = serviceFor(auro.authority);
    const impact = () => service.resetImpact("local_operator");
    expect(await impact()).toMatchObject({ openInvites: 1, pendingApprovals: 0, nodes: 0 });
    const redeem = vi.fn();
    const results = await applyMailboxMessage(
      {
        message_id: "node-mail",
        auro_id: auro.auroId,
        to: "gateway",
        from: {
          account_id: null,
          email: null,
          display_name: null,
          device_fp: `fp:${"c1".repeat(32)}`,
          reported_by: "aurotrone-id",
        },
        location_hint: null,
        payload: { kind: "node_redemption", redemption },
        received_at: nowSeconds(),
        expires_at: nowSeconds() + 600,
      },
      {
        submit: (input) => auro.authority.submit(input, "mailbox"),
        redeem,
        redeemNode: (input) => auro.authority.redeemNode(input),
      },
    );
    expect(results).toMatchObject([{ ok: true, status: "pending" }]);
    expect(redeem).not.toHaveBeenCalled();
    expect(await impact()).toMatchObject({ openInvites: 0, pendingApprovals: 1, nodes: 0 });
    expect(await auro.authority.resolvePeer(peerKey)).toBeUndefined();
    expect((await auro.authority.admittedPeerKeys()).admitted).not.toContain(peerKey);
    const pending = await auro.authority.ownerView(auro.w1);
    expect(pending?.node_invites).toMatchObject([
      { inviteId, status: "pending", pending: { peerKey } },
    ]);
    expect(pending?.node_invites[0]?.pending?.verificationCode).toBe(
      await nodeVerificationCode(redemption.body),
    );
    expect(pending?.node_invites[0]?.pending?.description).toEqual(redemption.body.description);
    expect(JSON.stringify(pending)).not.toContain(bytesToHex(proofKey));
    const reloaded = createAurotroneIdAuthority(auro.store);
    expect((await reloaded.ownerView(auro.w1))?.node_invites).toEqual(pending?.node_invites);
    expect(await auro.authority.submit(await approve(), "tunnel")).toMatchObject({ ok: true });
    expect(await impact()).toMatchObject({ openInvites: 0, pendingApprovals: 0, nodes: 1 });
    expect(await auro.authority.resolvePeer(peerKey)).toEqual({
      kind: "node",
      peerKey,
      authority: {
        auroId: auro.auroId,
        rootPub: auro.authority.current()!.authority!.anchor.root_pub,
        listedSeq: 2,
      },
    });
    expect((await auro.authority.admittedPeerKeys()).admitted).toContain(peerKey);
    expect(await auro.authority.ownerView(peerKey)).toBeUndefined();
    expect((await auro.authority.ownerView(auro.w1))?.node_invites[0]?.status).toBe("approved");
    await auro.authority.bindToken("node-device", "node", peerKey);
    expect(await auro.authority.orphanedTokens()).toEqual([]);
    expect(
      await service.submitStatement(
        "tunnel",
        await auro.sign({ op: "remove_node", peer_key: peerKey }),
      ),
    ).toMatchObject({
      ok: true,
      events: expect.arrayContaining([{ type: "remove_node_pairings", peer_keys: [peerKey] }]),
    });
    expect(auro.authority.currentPeer(peerKey)).toBeUndefined();
    expect(effects.removeNodePairings).toHaveBeenCalledWith([peerKey]);
    expect(effects.closeConnections).toHaveBeenCalled();
    expect(effects.revokeDeviceTokens).toHaveBeenCalledWith([
      { deviceId: "node-device", role: "node", peerKey },
    ]);
    expect(await auro.authority.orphanedTokens()).toEqual([]);
    await service.stop();
  });

  it("rejects mailbox registration, wrong proof and approvals after pending expiry", async () => {
    const { auro, cap, proofKey, redemption, approve, peerKey } = await nodeInvite();
    expect(await auro.authority.registerNodeInvite({ cap, proofKey }, "mailbox")).toMatchObject({
      ok: false,
      code: "not_direct",
    });
    expect(
      await auro.authority.registerNodeInvite({ cap, proofKey: new Uint8Array(32) }, "tunnel"),
    ).toMatchObject({ ok: false, code: "bad_proof" });
    await auro.authority.registerNodeInvite({ cap, proofKey }, "tunnel");
    vi.useFakeTimers({ toFake: ["Date"] });
    const deadline = nowSeconds() + PENDING_REDEMPTION_TTL_SECONDS;
    await auro.authority.redeemNode(redemption);
    expect(auro.authority.nextPeopleExpiry()).toBe(deadline);
    vi.setSystemTime(deadline * 1000);
    expect((await auro.authority.ownerView(auro.w1))?.node_invites[0]?.status).toBe("expired");
    expect(await auro.authority.submit(await approve(), "tunnel")).toMatchObject({
      ok: false,
      code: "invite_not_pending",
    });
    expect((await auro.authority.admittedPeerKeys()).admitted).not.toContain(peerKey);
    expect(auro.authority.current()?.authority?.node_invites).toEqual({});
  });
});

it("reconciles after late effect binding even with Labs off, without retiring current listings", async () => {
  const { auro, cap, proofKey, redemption, approve, peerKey } = await nodeInvite();
  await auro.authority.registerNodeInvite({ cap, proofKey }, "tunnel");
  await auro.authority.redeemNode(redemption);
  await auro.authority.submit(await approve(), "tunnel");
  const principal = auro.authority.currentPeer(peerKey);
  assert(principal?.kind === "node" && principal.authority);
  const source = {
    approvedVia: "aurotrone-id-node" as const,
    peerKey,
    authority: principal.authority,
  };
  const service = createAurotroneIdService({
    getConfig: () => ({ enabled: false }),
    getStateDir: () => "/unused",
    getGatewayServer: () => undefined,
    createAuthority: async () => auro.authority,
    log: { info: vi.fn(), warn: vi.fn() },
  });
  await service.loadTokenBindings();
  const reconciled = new Promise<void>((resolve, reject) => {
    service.bindEffects(async () => ({
      captureConnections: () => [],
      closeConnections: () => {},
      revokeDeviceTokens: async (tokens) => [...tokens],
      reconcileNodePairings: async (isCurrent) => {
        try {
          expect(isCurrent(source)).toBe(true);
          expect(
            isCurrent({ ...source, authority: { ...source.authority, rootPub: "reset-root" } }),
          ).toBe(false);
          resolve();
        } catch (error) {
          reject(error instanceof Error ? error : new Error(String(error)));
        }
      },
    }));
  });
  try {
    await reconciled;
  } finally {
    await service.stop();
  }
});
