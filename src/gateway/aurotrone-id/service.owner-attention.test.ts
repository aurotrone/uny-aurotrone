import { describe, expect, it, vi } from "vitest";
import {
  formatIrohEndpointKey,
  type MailboxMessage,
} from "../../../packages/aurotrone-id-protocol/src/index.js";
import { createAurotroneIdAuthority } from "./authority.js";
import type { AurotroneIdAuthority } from "./authority.js";
import { applyMailboxMessage } from "./mailbox-reader.js";
import {
  linkedAuro,
  memoryStore,
  nowSeconds,
  ownerInvite,
  redemptionMail,
  serviceFor,
  type LinkedAuro,
} from "./aurotrone-id.test-support.js";

async function redeem(auro: LinkedAuro, authority: AurotroneIdAuthority, email: string) {
  const invite = await ownerInvite(auro, { email });
  expect(
    await authority.registerInvite(
      { cap: invite.cap, proofKey: invite.proofKey },
      "local_operator",
    ),
  ).toMatchObject({ ok: true });
  const mail = await redemptionMail({
    auroId: auro.auroId,
    inviteId: invite.inviteId,
    proofKey: invite.proofKey,
    accountId: `acct-${email}`,
    email,
  });
  const sink = {
    submit: (statement: unknown) => authority.submit(statement, "mailbox"),
    redeem: (redemption: unknown, sender: Parameters<AurotroneIdAuthority["redeem"]>[1]) =>
      authority.redeem(redemption, sender),
    redeemNode: (redemption: unknown) => authority.redeemNode(redemption),
  };
  await applyMailboxMessage(mail.message, sink);
  await applyMailboxMessage(mail.message, sink);
  return invite.inviteId;
}

function browserMail(
  auro: LinkedAuro,
  requestId: string,
  action: "request" | "cancel",
): MailboxMessage {
  const now = nowSeconds();
  return {
    message_id: `browser-${requestId}-${action}`,
    auro_id: auro.auroId,
    to: "gateway",
    from: {
      account_id: "member",
      display_name: "Claimed name",
      email: null,
      device_fp: null,
      reported_by: "aurotrone-id",
    },
    received_at: now,
    expires_at: now + 86400,
    location_hint: null,
    payload: {
      kind: "member_browser_request",
      request_id: requestId,
      action,
      member_account_id: "member",
      label: "Safari on iOS",
      expires_at: now + 1800,
    },
  };
}

describe("Aurotrone ID owner alerts", () => {
  it("raises a member browser request once, named by the member's current profile", async () => {
    const store = memoryStore();
    const auro = await linkedAuro(store);
    const alerts = vi.fn();
    const { service } = serviceFor(auro.authority, undefined, undefined, {
      onOwnerAttention: alerts,
    });
    expect(
      await auro.authority.submit(
        await auro.sign({
          op: "add",
          account_id: "member",
          role: "viewer",
          peer_keys: [formatIrohEndpointKey(new Uint8Array(32).fill(7))],
          invite_id: null,
        }),
        "tunnel",
      ),
    ).toMatchObject({ ok: true });
    await store.profiles.save({ accountId: "member", name: "Josh", email: "josh@example.test" });
    await service.linkStatus();

    const request = browserMail(auro, "a".repeat(32), "request");
    await auro.authority.memberBrowserRequest(request);
    await auro.authority.memberBrowserRequest(request);
    await vi.waitFor(() => expect(alerts).toHaveBeenCalledOnce());
    const [item, isCurrent] = alerts.mock.calls[0]!;
    expect(item).toMatchObject({
      kind: "browser-request",
      name: "Josh",
      email: "josh@example.test",
      browser: "Safari on iOS",
    });
    expect(isCurrent()).toBe(true);

    await auro.authority.memberBrowserRequest(browserMail(auro, "a".repeat(32), "cancel"));
    expect(isCurrent()).toBe(false);
    expect(alerts).toHaveBeenCalledOnce();
  });

  it("raises a join request once and not again after a restart", async () => {
    const store = memoryStore();
    const auro = await linkedAuro(store);
    const alerts = vi.fn();
    const { service } = serviceFor(auro.authority, undefined, undefined, {
      onOwnerAttention: alerts,
    });
    await service.linkStatus();
    const first = await redeem(auro, auro.authority, "bob@example.test");
    expect(alerts.mock.calls.map(([item]) => item)).toEqual([
      expect.objectContaining({ kind: "member-join", name: "Bob", email: "bob@example.test" }),
    ]);
    expect(alerts.mock.calls[0]![0].id).toContain(first);

    const restarted = createAurotroneIdAuthority(store);
    const restartedAlerts = vi.fn();
    const { service: restartedService } = serviceFor(restarted, undefined, auro.stateDir, {
      onOwnerAttention: restartedAlerts,
    });
    await restartedService.linkStatus();
    const second = await redeem(auro, restarted, "carol@example.test");
    expect(restartedAlerts.mock.calls.map(([item]) => item.id)).toEqual([
      expect.stringContaining(second),
    ]);
  });
});
