import { afterEach, describe, expect, it, vi } from "vitest";
import { bytesToBase64url } from "../../../packages/aurotrone-id-protocol/src/index.js";
import { applyMailboxMessage } from "./mailbox-reader.js";
import {
  linkedAuro,
  ownerInvite,
  redemptionMail,
  serviceFor,
  type LinkedAuro,
} from "./aurotrone-id.test-support.js";

async function redeem(auro: LinkedAuro, invite: Awaited<ReturnType<typeof ownerInvite>>) {
  const mail = await redemptionMail({
    auroId: auro.auroId,
    inviteId: invite.inviteId,
    proofKey: invite.proofKey,
    accountId: "acct-bob",
    email: "bob@example.com",
  });
  const [result] = await applyMailboxMessage(mail.message, {
    submit: (statement) => auro.authority.submit(statement, "mailbox"),
    redeem: (redemption, sender) => auro.authority.redeem(redemption, sender),
    redeemNode: (redemption) => auro.authority.redeemNode(redemption),
  });
  return { result, peerKey: mail.peerKey };
}

async function invitedAuro() {
  const auro = await linkedAuro();
  const { service, log } = serviceFor(auro.authority);
  const invite = await ownerInvite(auro, { email: "bob@example.com" });
  expect(
    await service.registerInvite("local_operator", { cap: invite.cap, proofKey: invite.proofKey }),
  ).toMatchObject({ ok: true });
  return { auro, service, invite, log };
}

describe("Gateway invites (spec section 6.3)", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("registers an owner-signed invite and lists it as open without the proof key", async () => {
    const { service, invite } = await invitedAuro();
    const link = await service.linkStatus();
    expect(link.invites).toEqual([
      expect.objectContaining({ inviteId: invite.inviteId, status: "open", role: "operator" }),
    ]);
    expect(JSON.stringify(link)).not.toContain(bytesToBase64url(invite.proofKey));
  });

  it.each(["mailbox", undefined] as const)(
    "refuses to register an invite over %s",
    async (channel) => {
      const auro = await linkedAuro();
      const { service } = serviceFor(auro.authority);
      const invite = await ownerInvite(auro, { email: "bob@example.com" });
      expect(
        await service.registerInvite(channel, { cap: invite.cap, proofKey: invite.proofKey }),
      ).toMatchObject({ ok: false, code: "not_direct" });
    },
  );

  it("refuses a proof key that does not match the cap", async () => {
    const auro = await linkedAuro();
    const { service } = serviceFor(auro.authority);
    const invite = await ownerInvite(auro, { email: "bob@example.com" });
    expect(
      await service.registerInvite("tunnel", { cap: invite.cap, proofKey: new Uint8Array(32) }),
    ).toMatchObject({ ok: false, code: "bad_proof" });
  });

  it("records a mailbox redemption as pending with the reported sender, admitting nothing", async () => {
    const { auro, service, invite } = await invitedAuro();
    const { result, peerKey } = await redeem(auro, invite);
    expect(result).toMatchObject({ ok: true, status: "pending" });
    expect((await auro.authority.admittedPeerKeys()).admitted).not.toContain(peerKey);
    const [view] = (await service.linkStatus()).invites ?? [];
    expect(view).toMatchObject({
      status: "pending",
      pending: {
        accountId: "acct-bob",
        peerKey,
        reported: { email: "bob@example.com", displayName: "Bob", locationHint: "Lisbon, PT" },
      },
    });
    expect(view?.pending?.decideBy).toBe((view?.pending?.requestedAt ?? 0) + 7 * 86400);
  });

  it("approves a pending redemption sent directly by an owner device and admits the invitee", async () => {
    const { auro, service, invite } = await invitedAuro();
    const { peerKey } = await redeem(auro, invite);
    const approval = await auro.sign({
      op: "add",
      account_id: "acct-bob",
      role: "operator",
      peer_keys: [peerKey],
      invite_id: invite.inviteId,
    });
    expect(await service.submitStatement("tunnel", approval)).toMatchObject({ ok: true });
    expect((await auro.authority.admittedPeerKeys()).admitted).toContain(peerKey);
    const link = await service.linkStatus();
    expect(link.members).toEqual([
      expect.objectContaining({ accountId: "acct-bob", email: "bob@example.com" }),
    ]);
    expect(link.invites?.[0]).toMatchObject({ status: "approved" });
  });

  it("keeps approved member details after their expired invite is swept", async () => {
    const { auro, service, invite } = await invitedAuro();
    const { peerKey } = await redeem(auro, invite);
    const approval = await auro.sign({
      op: "add",
      account_id: "acct-bob",
      role: "operator",
      peer_keys: [peerKey],
      invite_id: invite.inviteId,
    });
    expect(await service.submitStatement("tunnel", approval)).toMatchObject({ ok: true });
    const [before] = (await service.linkStatus()).members ?? [];
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + (7 * 86400 + 301) * 1000);
    const next = await ownerInvite(auro, { email: "carol@example.com" });
    expect(
      await service.registerInvite("local_operator", {
        cap: next.cap,
        proofKey: next.proofKey,
      }),
    ).toMatchObject({ ok: true });
    expect(auro.authority.current()?.invite_reports?.[invite.inviteId]).toBeUndefined();
    expect((await service.linkStatus()).members).toEqual([
      expect.objectContaining({
        accountId: "acct-bob",
        email: "bob@example.com",
        displayName: "Bob",
        approvedAt: before?.approvedAt,
      }),
    ]);
    expect(await service.connectionIdentity("tunnel", peerKey)).toMatchObject({
      kind: "member",
      email: "bob@example.com",
      displayName: "Bob",
    });
  });

  it("denies a pending redemption: the invite is used up and nobody is admitted", async () => {
    const { auro, service, invite } = await invitedAuro();
    const { peerKey } = await redeem(auro, invite);
    const deny = await auro.sign({ op: "deny_invite", invite_id: invite.inviteId });
    expect(await service.submitStatement("local_operator", deny)).toMatchObject({ ok: true });
    expect((await auro.authority.admittedPeerKeys()).admitted).not.toContain(peerKey);
    expect((await service.linkStatus()).invites?.[0]).toMatchObject({ status: "denied" });
    const again = await redeem(auro, invite);
    expect(again.result).toMatchObject({ ok: false, code: "invite_used" });
  });

  it("expires a pending redemption after seven days and refuses a late approval", async () => {
    const { auro, service, invite } = await invitedAuro();
    const { peerKey } = await redeem(auro, invite);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + 7 * 86400 * 1000 + 1000);
    expect((await service.linkStatus()).invites?.[0]).toMatchObject({ status: "expired" });
    const late = await auro.sign({
      op: "add",
      account_id: "acct-bob",
      role: "operator",
      peer_keys: [peerKey],
      invite_id: invite.inviteId,
    });
    expect(await service.submitStatement("tunnel", late)).toMatchObject({
      ok: false,
      code: "invite_not_pending",
    });
    expect((await auro.authority.admittedPeerKeys()).admitted).not.toContain(peerKey);
    expect((await service.linkStatus()).invites?.[0]).toMatchObject({ status: "expired" });
  });

  it("deletes a spent invite and its report on the next write", async () => {
    const { auro, service, invite } = await invitedAuro();
    await redeem(auro, invite);
    const deny = await auro.sign({ op: "deny_invite", invite_id: invite.inviteId });
    expect(await service.submitStatement("local_operator", deny)).toMatchObject({ ok: true });
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + (7 * 86400 + 301) * 1000);
    const next = await ownerInvite(auro, { email: "carol@example.com" });
    const proofKey = next.proofKey;
    await expect(
      service.registerInvite("local_operator", { cap: next.cap, proofKey }),
    ).resolves.toMatchObject({ ok: true });
    const stored = await auro.authority.load();
    expect(Object.keys(stored?.authority?.invites ?? {})).toEqual([next.inviteId]);
    expect(stored?.invite_reports?.[invite.inviteId]).toBeUndefined();
  });

  it("keeps a redemption pending inside the seven-day window", async () => {
    const { auro, service, invite } = await invitedAuro();
    await redeem(auro, invite);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + 6 * 86400 * 1000);
    expect((await service.linkStatus()).invites?.[0]).toMatchObject({ status: "pending" });
  });
});
