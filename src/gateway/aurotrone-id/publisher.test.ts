import { describe, expect, it, vi } from "vitest";
import {
  formatEd25519PublicKey,
  formatIrohEndpointKey,
  generateEd25519Signer,
  randomBytes,
  signStatement,
  type IrohEndpointKey,
} from "../../../packages/aurotrone-id-protocol/src/index.js";
import { DiscoveryRequestError } from "./discovery-client.js";
import { linkedAuro, nowSeconds } from "./aurotrone-id.test-support.js";
import { isRetryableDiscoveryError, publishAuro } from "./publisher.js";

async function setup(publishedBindingSeq: number, pending = false) {
  const auro = await linkedAuro();
  await auro.authority.recordDiscovery({
    owner_account_id: "acct-owner",
    published_binding_seq: publishedBindingSeq,
    published_snapshot_seq: 1,
    publish_pending: pending,
  });
  const client = {
    registerAuro: vi.fn(),
    publishDescriptor: vi.fn(async (): Promise<void> => {
      throw new DiscoveryRequestError(503, "unavailable", "temporary failure");
    }),
    publishSnapshot: vi.fn(async (): Promise<void> => {}),
  };
  const publish = async () =>
    await publishAuro({
      record: auro.authority.current()!,
      relayUrl: "https://relay.example.test/",
      client: client as never,
      signer: await generateEd25519Signer(),
    });
  return { client, publish };
}

describe("publishAuro", () => {
  it.each([false, true])(
    "retains pending label changes after a same-second stale snapshot (pending=%s)",
    async (pending) => {
      const { client, publish } = await setup(1, pending);
      client.publishDescriptor.mockResolvedValueOnce(undefined);
      client.publishSnapshot.mockRejectedValueOnce(
        new DiscoveryRequestError(409, "stale_snapshot", "issued_at must be newer"),
      );
      expect(await publish()).toMatchObject({
        state: "failed",
        code: "stale_snapshot",
        retryable: pending,
      });
    },
  );

  it("still publishes the snapshot when the descriptor republish fails and Discovery has the binding", async () => {
    const { client, publish } = await setup(1);
    const outcome = await publish();
    expect(client.publishSnapshot).toHaveBeenCalledTimes(1);
    expect(outcome).toMatchObject({ state: "failed", code: "unavailable", retryable: true });
  });

  it("holds the snapshot back while Discovery lacks the binding it is signed for", async () => {
    const { client, publish } = await setup(0);
    const outcome = await publish();
    expect(client.publishSnapshot).not.toHaveBeenCalled();
    expect(outcome).toMatchObject({ state: "failed", retryable: true });
  });

  it("reports a snapshot failure as retryable when it is transient", async () => {
    const { client, publish } = await setup(1);
    client.publishDescriptor.mockResolvedValueOnce(undefined);
    client.publishSnapshot.mockRejectedValueOnce(new TypeError("fetch failed"));
    expect(await publish()).toMatchObject({ state: "failed", retryable: true });
  });
});

describe("publishAuro first registration", () => {
  it("reports the registered account when the snapshot fails after registration", async () => {
    const auro = await linkedAuro();
    const client = {
      registerAuro: vi.fn(async () => ({ owner_account_id: "acct-new" })),
      publishDescriptor: vi.fn(),
      publishSnapshot: vi.fn(async (): Promise<void> => {
        throw new TypeError("fetch failed");
      }),
    };
    const outcome = await publishAuro({
      record: auro.authority.current()!,
      relayUrl: "https://relay.example.test/",
      client: client as never,
      signer: await generateEd25519Signer(),
      enrollmentCode: "one-time-code",
    });
    expect(outcome).toMatchObject({ state: "failed", retryable: true, ownerAccountId: "acct-new" });
  });

  it("does not report an account when registration itself failed", async () => {
    const auro = await linkedAuro();
    const client = {
      registerAuro: vi.fn(async () => {
        throw new DiscoveryRequestError(503, "unavailable", "x");
      }),
      publishDescriptor: vi.fn(),
      publishSnapshot: vi.fn(),
    };
    const outcome = await publishAuro({
      record: auro.authority.current()!,
      relayUrl: "https://relay.example.test/",
      client: client as never,
      signer: await generateEd25519Signer(),
      enrollmentCode: "one-time-code",
    });
    expect(outcome).toMatchObject({ state: "failed", retryable: true });
    expect(outcome).not.toHaveProperty("ownerAccountId");
    expect(client.publishSnapshot).not.toHaveBeenCalled();
  });
});

describe("isRetryableDiscoveryError", () => {
  it.each([
    [new TypeError("fetch failed"), true],
    [new DiscoveryRequestError(500, "unavailable", "x"), true],
    [new DiscoveryRequestError(503, "unavailable", "x"), true],
    [new DiscoveryRequestError(409, "conflict", "concurrent update; retry"), true],
    [new DiscoveryRequestError(429, "rate_limited", "x"), true],
    [new DiscoveryRequestError(400, "bad_request", "x"), false],
    [new DiscoveryRequestError(403, "forbidden", "x"), false],
    [new DiscoveryRequestError(404, "not_found", "x"), false],
  ])("%s -> %s", (error, expected) => {
    expect(isRetryableDiscoveryError(error)).toBe(expected);
  });
});

describe("publishAuro after a re-bind", () => {
  async function rebound() {
    const auro = await linkedAuro();
    await auro.authority.recordDiscovery({
      owner_account_id: "acct-owner",
      published_binding_seq: 1,
      published_snapshot_seq: 1,
    });
    const kGw = await generateEd25519Signer();
    const keys = {
      kSrv: formatIrohEndpointKey(randomBytes(32)) as IrohEndpointKey,
      kGw: formatEd25519PublicKey(kGw.publicKey),
    };
    const prep = await auro.authority.prepareRebind(keys);
    if ("ok" in prep) {
      throw new Error(prep.detail);
    }
    const { current: _current, root_pub: _root, ...body } = prep;
    const binding = await signStatement(
      "ServerBinding",
      { ...body, issued_at: nowSeconds() },
      auro.root,
    );
    expect(await auro.authority.commitRebind(binding, "local_operator", keys)).toMatchObject({
      ok: true,
    });
    const client = {
      registerAuro: vi.fn(),
      publishDescriptor: vi.fn(async (): Promise<void> => {}),
      publishSnapshot: vi.fn(async (): Promise<void> => {}),
    };
    const publish = async (enrollmentCode: string | null = "LINK-CODE") =>
      await publishAuro({
        record: auro.authority.current()!,
        relayUrl: "https://relay.example.test/",
        client: client as never,
        signer: kGw,
        ...(enrollmentCode ? { enrollmentCode } : {}),
      });
    return { auro, client, publish, keys };
  }

  it("publishes the new binding, its snapshot and the owner's code in one write", async () => {
    const { client, publish, keys } = await rebound();
    expect(await publish()).toMatchObject({ state: "published" });
    expect(client.publishSnapshot).not.toHaveBeenCalled();
    expect(client.publishDescriptor).toHaveBeenCalledWith(
      expect.objectContaining({
        binding: expect.objectContaining({ body: expect.objectContaining({ binding_seq: 2 }) }),
      }),
      {
        code: "LINK-CODE",
        snapshot: expect.objectContaining({
          signer: keys.kGw,
          body: expect.objectContaining({ binding_seq: 2 }),
        }),
      },
    );
  });

  it("asks for a link code when it has none, or Discovery refused the one it had", async () => {
    const { client, publish } = await rebound();
    expect(await publish(null)).toMatchObject({ state: "failed", code: "needs_link_code" });
    expect(client.publishDescriptor).not.toHaveBeenCalled();
    client.publishDescriptor.mockRejectedValueOnce(
      new DiscoveryRequestError(410, "code_invalid", "expired"),
    );
    expect(await publish()).toMatchObject({
      state: "failed",
      code: "needs_link_code",
      retryable: false,
    });
  });

  it("sends no separate snapshot when that write fails", async () => {
    const { client, publish } = await rebound();
    client.publishDescriptor.mockRejectedValueOnce(
      new DiscoveryRequestError(503, "unavailable", "down"),
    );
    expect(await publish()).toMatchObject({ state: "failed", retryable: true });
    expect(client.publishSnapshot).not.toHaveBeenCalled();
  });

  it("goes back to separate writes once Discovery has the binding", async () => {
    const { auro, client, publish } = await rebound();
    await auro.authority.recordDiscovery({ published_binding_seq: 2 });
    expect(await publish()).toMatchObject({ state: "published" });
    expect(client.publishDescriptor).toHaveBeenCalledWith(expect.anything());
    expect(client.publishDescriptor.mock.calls[0]).toHaveLength(1);
    expect(client.publishSnapshot).toHaveBeenCalledTimes(1);
  });
});

describe("publishAuro on a machine Discovery has moved past", () => {
  async function refusedWith(code: "stale_binding" | "conflict", signer?: "other root") {
    const auro = await linkedAuro();
    await auro.authority.recordDiscovery({
      owner_account_id: "acct-owner",
      published_binding_seq: 1,
      published_snapshot_seq: 1,
    });
    const ours = auro.authority.current()!.binding!.body;
    const published = await signStatement(
      "ServerBinding",
      {
        ...ours,
        binding_seq: code === "conflict" ? 1 : 3,
        k_srv: formatIrohEndpointKey(randomBytes(32)),
        k_gw: formatEd25519PublicKey((await generateEd25519Signer()).publicKey),
      },
      signer ? await generateEd25519Signer() : auro.root,
    );
    const client = {
      registerAuro: vi.fn(),
      publishDescriptor: vi.fn(async (): Promise<void> => {
        throw new DiscoveryRequestError(409, code, "refused", published);
      }),
      publishSnapshot: vi.fn(async (): Promise<void> => {}),
    };
    return await publishAuro({
      record: auro.authority.current()!,
      relayUrl: "https://relay.example.test/",
      client: client as never,
      signer: await generateEd25519Signer(),
    });
  }

  it.each(["stale_binding", "conflict"] as const)(
    "reports binding_superseded with the root-verified published keys (%s)",
    async (code) => {
      const outcome = await refusedWith(code);
      expect(outcome).toMatchObject({
        state: "failed",
        code: "binding_superseded",
        retryable: false,
        superseded: { bindingSeq: 1, publishedBindingSeq: code === "conflict" ? 1 : 3 },
      });
    },
  );

  it("treats a published binding that does not verify under the root as an integrity error", async () => {
    expect(await refusedWith("stale_binding", "other root")).toMatchObject({
      state: "failed",
      code: "discovery_integrity",
      retryable: false,
    });
  });
});
