import { describe, expect, it, vi } from "vitest";
import {
  createMemberRecoveryKit,
  fingerprint,
  formatEd25519PublicKey,
  formatIrohEndpointKey,
  generateEd25519Signer,
  randomBytes,
  signStatement,
  type MailboxMessage,
} from "../../../packages/aurotrone-id-protocol/src/index.js";
import * as protocol from "../../../packages/aurotrone-id-protocol/src/index.js";
import { createAurotroneIdAuthority } from "./authority.js";
import { applyMailboxMessage } from "./mailbox-reader.js";
import * as membershipViews from "./membership-views.js";
import {
  linkedAuro,
  memoryStore,
  ownerInvite,
  redemptionMail,
  serviceFor,
} from "./aurotrone-id.test-support.js";

describe("Gateway member recovery", () => {
  it.each([undefined, null, {}, { type: "MembershipChange", body: null }])(
    "refuses malformed recovery mail before dispatch",
    async (statement) => {
      const sink = { submit: vi.fn(), redeem: vi.fn(), redeemNode: vi.fn() };
      const message = {
        payload: { kind: "member_recovery", statement },
      } as unknown as MailboxMessage;
      expect(await applyMailboxMessage(message, sink)).toMatchObject([
        { ok: false, code: "unsupported" },
      ]);
      expect(sink.submit).not.toHaveBeenCalled();
    },
  );

  it.each(["Recovered browser", "", "   ", "Bob browser"])(
    "persists recovery history with the canonical label %j and retains it after removal",
    async (label) => {
      const store = memoryStore();
      const auro = await linkedAuro(store);
      const invite = await ownerInvite(auro, { email: "recovery@example.test", role: "viewer" });
      expect(
        await auro.authority.registerInvite(
          { cap: invite.cap, proofKey: invite.proofKey },
          "tunnel",
        ),
      ).toMatchObject({ ok: true });
      const mail = await redemptionMail({
        auroId: auro.auroId,
        inviteId: invite.inviteId,
        proofKey: invite.proofKey,
        accountId: "recovery-member",
        email: "recovery@example.test",
      });
      expect(
        await auro.authority.redeem(mail.message.payload.redemption, mail.message.from),
      ).toMatchObject({ ok: true });
      expect(
        await auro.authority.submit(
          await auro.sign({
            op: "add",
            account_id: "recovery-member",
            role: "viewer",
            peer_keys: [mail.peerKey],
            invite_id: invite.inviteId,
          }),
          "tunnel",
        ),
      ).toMatchObject({ ok: true });
      const { signer: kit } = await createMemberRecoveryKit({
        auro_id: auro.auroId,
        account_id: "recovery-member",
        hostname: auro.prep.hostname,
        root_fp: await fingerprint(formatEd25519PublicKey(auro.root.publicKey)),
      });
      const registration = await auro.sign(
        {
          op: "set_member_recovery_kit",
          account_id: "recovery-member",
          device_pub: formatEd25519PublicKey(kit.publicKey),
        },
        mail.signer,
      );
      expect(await auro.authority.submit(registration, "tunnel")).toMatchObject({ ok: true });
      const restarted = createAurotroneIdAuthority(store);
      await restarted.load();
      const { service } = serviceFor(restarted);
      expect(await restarted.memberView(mail.peerKey)).toMatchObject({
        account_id: "recovery-member",
        role: "viewer",
        recovery_kit: {
          device_pub: formatEd25519PublicKey(kit.publicKey),
          saved_at: registration.body.issued_at,
        },
      });
      expect((await restarted.ownerView(auro.w1))?.members[0]?.recovery_kit).toEqual({
        device_pub: formatEd25519PublicKey(kit.publicKey),
        saved_at: registration.body.issued_at,
      });
      expect((await service.linkStatus()).members).toMatchObject([{ recoveryKit: true }]);
      const browser = await generateEd25519Signer();
      const peer = formatIrohEndpointKey(randomBytes(32));
      const recovered = await signStatement(
        "MembershipChange",
        {
          auro_id: auro.auroId,
          seq: restarted.current()!.authority!.seq + 1,
          issued_at: Math.floor(Date.now() / 1000),
          target: {
            op: "add_member_device",
            account_id: "recovery-member",
            device_pub: formatEd25519PublicKey(browser.publicKey),
            peer_key: peer,
            label,
          },
        },
        kit,
      );
      const sink = {
        submit: (statement: unknown) => restarted.submit(statement, "mailbox"),
        redeem: (redemption: unknown, sender: Parameters<typeof restarted.redeem>[1]) =>
          restarted.redeem(redemption, sender),
        redeemNode: (redemption: unknown) => restarted.redeemNode(redemption),
      };
      const recoveryMail = {
        ...mail.message,
        payload: { kind: "member_recovery" as const, statement: recovered },
      };
      vi.spyOn(store, "write").mockRejectedValueOnce(new Error("storage unavailable"));
      await expect(applyMailboxMessage(recoveryMail, sink)).rejects.toThrow("storage unavailable");
      expect((await restarted.admittedPeerKeys()).admitted).not.toContain(peer);
      expect((await service.linkStatus()).recoveryUses).toEqual([]);
      expect(await applyMailboxMessage(recoveryMail, sink)).toMatchObject([{ ok: true }]);
      const use = {
        seq: recovered.body.seq,
        accountId: "recovery-member",
        memberName: "Bob",
        deviceLabel:
          !label.trim() || label === "Bob browser"
            ? `${label.trim() || "Device"} (${(await fingerprint(formatEd25519PublicKey(browser.publicKey))).slice(3, 11)})`
            : label,
        peerKey: peer,
        peerFp: await fingerprint(peer),
        usedAt: expect.any(Number),
      };
      expect((await service.linkStatus()).recoveryUses).toEqual([use]);
      expect((await createAurotroneIdAuthority(store).load())?.member_recovery_uses).toEqual([use]);
      expect(await applyMailboxMessage(recoveryMail, sink)).toMatchObject([
        { ok: false, code: "seq_conflict" },
      ]);
      expect((await service.linkStatus()).recoveryUses).toEqual([use]);
      const projection = vi.spyOn(membershipViews, "describeMemberDevices");
      const hashing = vi.spyOn(protocol, "fingerprint");
      const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 3_600_000);
      const writes = vi.spyOn(store, "write").mockClear();
      try {
        await restarted.recordDiscovery({ mailbox_cursor: "after-recovery" });
        await restarted.recordSeen(peer);
        expect(writes).toHaveBeenCalledTimes(2);
        expect(projection).not.toHaveBeenCalled();
        expect(hashing).not.toHaveBeenCalled();
      } finally {
        projection.mockRestore();
        hashing.mockRestore();
        clock.mockRestore();
      }
      expect(await restarted.memberView(peer)).not.toHaveProperty("recoveryUses");
      expect(await restarted.memberView(peer)).toMatchObject({
        account_id: "recovery-member",
        role: "viewer",
        devices: expect.arrayContaining([
          expect.objectContaining({
            peer_key: peer,
            label: use.deviceLabel,
            approved_by: {
              kind: "member_recovery_kit",
              device_fp: await fingerprint(formatEd25519PublicKey(kit.publicKey)),
            },
          }),
        ]),
      });
      expect((await restarted.admittedPeerKeys()).admitted).not.toContain(
        formatIrohEndpointKey(kit.publicKey),
      );
      expect(
        await restarted.submit(
          await signStatement(
            "MembershipChange",
            {
              auro_id: auro.auroId,
              seq: restarted.current()!.authority!.seq + 1,
              issued_at: Math.floor(Date.now() / 1000),
              target: { op: "remove", account_id: "recovery-member" },
            },
            auro.device,
          ),
          "tunnel",
        ),
      ).toMatchObject({ ok: true });
      expect(await restarted.memberView(peer)).toBeUndefined();
      const fresh = await signStatement(
        "MembershipChange",
        { ...recovered.body, seq: restarted.current()!.authority!.seq + 1 },
        kit,
      );
      expect(
        await applyMailboxMessage(
          { ...mail.message, payload: { kind: "member_recovery", statement: fresh } },
          sink,
        ),
      ).toMatchObject([{ ok: false, code: "not_an_owner" }]);
      expect((await restarted.admittedPeerKeys()).admitted).not.toContain(peer);
      expect((await service.linkStatus()).recoveryUses).toEqual([use]);
    },
  );
});
