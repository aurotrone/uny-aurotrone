import { afterEach, describe, expect, it, vi } from "vitest";
import {
  formatEd25519PublicKey,
  formatIrohEndpointKey,
  generateEd25519Signer,
  OWNER_CAPABILITIES,
  randomBytes,
  signStatement,
} from "../../../packages/aurotrone-id-protocol/src/index.js";
import { resolveCoreOperatorGatewayMethodScope } from "../methods/core-method-policy.js";
import {
  authorizationClient,
  sendAuthorizationRequest,
} from "../server-methods.authorization.test-support.js";
import { aurotroneIdHandlers } from "../server-methods/aurotrone-id.js";
import type { GatewayRequestHandlerOptions } from "../server-methods/types.js";
import { linkedAuro, nowSeconds, serviceFor, type LinkedAuro } from "./aurotrone-id.test-support.js";
import type { AurotroneIdService } from "./service.js";

type Response = {
  ok: boolean;
  payload?: Record<string, unknown> & { link?: Record<string, unknown> };
  error?: { details?: { code?: string } };
};

const loopback = { internal: { isLocalClient: true } };
const tunnel = (peerKey: string) => ({
  internal: { isLocalClient: true as const, aurotroneIdPeerKey: peerKey },
});
const lan = { internal: {} };

async function call(
  service: AurotroneIdService,
  method: "aurotroneId.status" | "aurotroneId.people",
  client: unknown,
): Promise<Response> {
  let response: Response | undefined;
  await aurotroneIdHandlers[method]!({
    params: {},
    client,
    respond: (ok: boolean, payload?: Response["payload"], error?: Response["error"]) => {
      response = { ok, payload, error };
    },
    context: { aurotroneIdService: service, getRuntimeConfig: () => ({}) },
  } as unknown as GatewayRequestHandlerOptions);
  return response!;
}

async function addMember(auro: LinkedAuro, accountId: string, role: "operator" | "viewer") {
  const peerKey = formatIrohEndpointKey(randomBytes(32));
  const add = await auro.sign({
    op: "add",
    account_id: accountId,
    role,
    peer_keys: [peerKey],
    invite_id: null,
  });
  expect(await auro.authority.submit(add, "tunnel")).toMatchObject({ ok: true });
  return peerKey;
}

async function addExpiringOwner(auro: LinkedAuro, seconds: number) {
  const device = await generateEd25519Signer();
  const peerKey = formatIrohEndpointKey(randomBytes(32));
  const cert = await signStatement(
    "OwnerDeviceCert",
    {
      device_pub: formatEd25519PublicKey(device.publicKey),
      peer_keys: [peerKey],
      label: "borrowed laptop",
      scope: "owner",
      caps: [...OWNER_CAPABILITIES],
      issued_at: nowSeconds(),
      expires_at: nowSeconds() + seconds,
      root_epoch: 1,
    },
    auro.device,
  );
  const change = await auro.sign({ op: "add_owner_device", cert });
  expect(await auro.authority.submit(change, "tunnel")).toMatchObject({ ok: true });
  return peerKey;
}

const SUMMARY_KEYS = ["auroId", "hostname", "linked", "rootPub"];

afterEach(() => {
  vi.useRealTimers();
});

describe("Aurotrone ID people access", () => {
  it("needs the admin scope as well as an owner", () => {
    expect(resolveCoreOperatorGatewayMethodScope("aurotroneId.people")).toBe("operator.admin");
    expect(resolveCoreOperatorGatewayMethodScope("aurotroneId.status")).toBe("operator.read");
  });

  it("admits a verified viewer status read through the dispatcher without granting owner methods", async () => {
    const auro = await linkedAuro();
    const peerKey = await addMember(auro, "acct-viewer", "viewer");
    await addMember(auro, "acct-other", "operator");
    const { service } = serviceFor(auro.authority);
    const client = authorizationClient("viewer", ["operator.sessions.read"], {
      ...tunnel(peerKey),
      authenticatedUserProfile: {
        profileId: "viewer-profile",
        displayName: null,
        hasAvatar: false,
        updatedAt: 1,
      },
    });
    const context = { aurotroneIdService: service };
    const status = await sendAuthorizationRequest("aurotroneId.status", {}, { client, context });
    expect(status).toHaveBeenCalledWith(
      true,
      expect.objectContaining({
        owner: false,
        channel: "tunnel",
        connection: expect.objectContaining({ kind: "member", accountId: "acct-viewer" }),
      }),
    );
    const payload = status.mock.calls[0]?.[1];
    expect(Object.keys(payload.link).toSorted()).toEqual(SUMMARY_KEYS);
    expect(payload).not.toHaveProperty("ownerDeviceCount");
    expect(payload).not.toHaveProperty("publication");
    expect(JSON.stringify(payload)).not.toMatch(
      /acct-other|ownerDevices|sessionKey|runId|lastSeenAt/,
    );
    for (const method of ["aurotroneId.people", "aurotroneId.authority"]) {
      const response = await sendAuthorizationRequest(method, {}, { client, context });
      expect(response).toHaveBeenCalledWith(
        false,
        undefined,
        expect.objectContaining({ message: "missing scope: operator.admin" }),
      );
    }
    const unverified = authorizationClient(
      "unverified",
      ["operator.sessions.read"],
      tunnel(peerKey),
    );
    const denied = await sendAuthorizationRequest(
      "aurotroneId.status",
      {},
      { client: unverified, context },
    );
    expect(denied).toHaveBeenCalledWith(
      false,
      undefined,
      expect.objectContaining({
        message: "Session-scoped access requires a verified user profile.",
      }),
    );
  });

  it("gives a viewer and an operator member only the summary and refuses them people", async () => {
    const auro = await linkedAuro();
    const viewer = await addMember(auro, "acct-viewer", "viewer");
    const operator = await addMember(auro, "acct-operator", "operator");
    const { service } = serviceFor(auro.authority);
    for (const [key, self, other] of [
      [viewer, "acct-viewer", "acct-operator"],
      [operator, "acct-operator", "acct-viewer"],
    ] as const) {
      const status = await call(service, "aurotroneId.status", tunnel(key));
      expect(status.ok).toBe(true);
      expect(status.payload?.owner).toBe(false);
      expect(status.payload).not.toHaveProperty("ownerDeviceCount");
      expect(Object.keys(status.payload!.link!).toSorted()).toEqual(SUMMARY_KEYS);
      expect(status.payload?.connection).toMatchObject({ kind: "member", accountId: self });
      expect(JSON.stringify(status.payload)).not.toMatch(
        new RegExp(`${other}|sessionKey|runId|lastSeenAt`),
      );
      const people = await call(service, "aurotroneId.people", tunnel(key));
      expect(people).toMatchObject({ ok: false, error: { details: { code: "not_owner" } } });
    }
  });

  it("answers an owner device over the tunnel with members and their activity", async () => {
    const auro = await linkedAuro();
    await addMember(auro, "acct-operator", "operator");
    const { service } = serviceFor(auro.authority);
    const status = await call(service, "aurotroneId.status", tunnel(auro.w1));
    expect(status.payload?.owner).toBe(true);
    expect(status.payload?.ownerDeviceCount).toBe(1);
    expect(Object.keys(status.payload!.link!).toSorted()).toEqual(SUMMARY_KEYS);
    const people = await call(service, "aurotroneId.people", tunnel(auro.w1));
    expect(people.ok).toBe(true);
    expect(people.payload?.link).toMatchObject({
      members: [
        {
          accountId: "acct-operator",
          devices: [expect.objectContaining({ runs: [{ runId: "r1", sessionKey: "s1" }] })],
        },
      ],
      ownerDevices: [expect.objectContaining({ label: "phone" })],
    });
  });

  it("tells each connection who it is: loopback, owner device, member, anything else", async () => {
    const auro = await linkedAuro();
    const viewer = await addMember(auro, "acct-viewer", "viewer");
    const { service } = serviceFor(auro.authority);
    expect((await call(service, "aurotroneId.status", loopback)).payload?.connection).toEqual({
      kind: "local",
      accountEmail: null,
      accountName: null,
    });
    expect((await call(service, "aurotroneId.status", tunnel(auro.w1))).payload?.connection).toEqual(
      {
        kind: "owner",
        deviceLabel: "phone",
        ownerAccountId: null,
        accountEmail: null,
        accountName: null,
      },
    );
    expect((await call(service, "aurotroneId.status", tunnel(viewer))).payload?.connection).toEqual({
      kind: "member",
      role: "viewer",
      accountId: "acct-viewer",
      email: null,
      displayName: null,
      invitedBy: null,
    });
    const stranger = formatIrohEndpointKey(randomBytes(32));
    for (const client of [lan, tunnel(stranger)]) {
      expect((await call(service, "aurotroneId.status", client)).payload?.connection).toEqual({
        kind: "none",
      });
    }
  });

  it("shows the linked owner's verified name/email, and only inviter display details to members", async () => {
    const auro = await linkedAuro();
    await auro.authority.recordDiscovery({ owner_account_id: "acct-owner" });
    await auro.authority.recordVerifiedAccount({
      sub: "acct-owner",
      email: "owner@example.test",
      name: "Owner",
      exp: 2_000_000_000,
    });
    const member = await addMember(auro, "acct-member", "viewer");
    const { service } = serviceFor(auro.authority);
    for (const client of [loopback, tunnel(auro.w1)]) {
      const status = await call(service, "aurotroneId.status", client);
      expect(status.payload?.connection).toMatchObject({
        accountEmail: "owner@example.test",
        accountName: "Owner",
      });
      expect(status.payload?.ownerDeviceCount).toBe(1);
    }
    const status = await call(service, "aurotroneId.status", tunnel(member));
    expect(status.payload?.connection).toMatchObject({
      kind: "member",
      invitedBy: { name: "Owner", email: "owner@example.test" },
    });
    expect(status.payload).not.toHaveProperty("ownerDeviceCount");
    expect(status.payload?.connection).not.toHaveProperty("ownerAccountId");
    await service.stop();
  });

  it("answers the direct-loopback operator and refuses a LAN client", async () => {
    const auro = await linkedAuro();
    const { service } = serviceFor(auro.authority);
    expect((await call(service, "aurotroneId.people", loopback)).ok).toBe(true);
    expect((await call(service, "aurotroneId.status", lan)).payload?.owner).toBe(false);
    expect(await call(service, "aurotroneId.people", lan)).toMatchObject({
      ok: false,
      error: { details: { code: "not_owner" } },
    });
  });

  it("refuses an owner device once its certificate has expired", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: Date.UTC(2026, 9, 31, 12) });
    const auro = await linkedAuro();
    const expiring = await addExpiringOwner(auro, 60);
    const { service } = serviceFor(auro.authority);
    expect((await call(service, "aurotroneId.people", tunnel(expiring))).ok).toBe(true);
    vi.setSystemTime(Date.UTC(2026, 9, 31, 12, 1));
    expect((await call(service, "aurotroneId.status", tunnel(expiring))).payload?.owner).toBe(false);
    expect(await call(service, "aurotroneId.people", tunnel(expiring))).toMatchObject({
      ok: false,
      error: { details: { code: "not_owner" } },
    });
    expect((await call(service, "aurotroneId.people", tunnel(auro.w1))).ok).toBe(true);
  });

  it("refuses publication to a non-owner, which would disclose the owner account", async () => {
    const auro = await linkedAuro();
    const { service } = serviceFor(auro.authority);
    const publish = vi.spyOn(service, "publish");
    let response: { ok: boolean; error?: { details?: { code?: string } } } | undefined;
    await aurotroneIdHandlers["aurotroneId.authority"]!({
      params: { action: "publish" },
      client: lan,
      respond: (ok: boolean, _payload: unknown, error?: { details?: { code?: string } }) => {
        response = { ok, error };
      },
      context: {
        aurotroneIdService: service,
        getRuntimeConfig: () => ({ gateway: { aurotroneId: { enabled: true } } }),
        logGateway: { info: () => {}, warn: () => {} },
      },
    } as unknown as GatewayRequestHandlerOptions);
    expect(response).toMatchObject({ ok: false, error: { details: { code: "not_owner" } } });
    expect(publish).not.toHaveBeenCalled();
  });
});
