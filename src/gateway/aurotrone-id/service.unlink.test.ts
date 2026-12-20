import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import {
  formatIrohEndpointKey,
  parseStatement,
  PENDING_REDEMPTION_TTL_SECONDS,
  verifyAuroUnlink,
  type SignedStatement,
} from "../../../packages/aurotrone-id-protocol/src/index.js";
import { createAurotroneIdAuthority } from "./authority.js";
import { applyMailboxMessage, createMailboxSink } from "./mailbox-reader.js";
import {
  linkedAuro,
  memoryStore,
  ownerInvite,
  redemptionMail,
  serviceFor,
} from "./aurotrone-id.test-support.js";
import { createAurotroneIdService } from "./service.js";

afterEach(() => {
  vi.restoreAllMocks();
});

const config = { enabled: true, discoveryUrl: "https://discovery.example.test" };

async function auroWithMember() {
  const auro = await linkedAuro();
  await auro.authority.recordDiscovery({ owner_account_id: "owner", published_binding_seq: 1 });
  const peers = [1, 2].map((fill) => formatIrohEndpointKey(new Uint8Array(32).fill(fill)));
  const { service, effects, log } = serviceFor(auro.authority, config);
  const added = await service.submitStatement(
    "local_operator",
    await auro.sign({
      op: "add",
      account_id: "member",
      role: "operator",
      peer_keys: [peers[0]!],
      invite_id: null,
    }),
  );
  expect(added.ok).toBe(true);
  expect(
    (
      await service.submitStatement(
        "local_operator",
        await auro.sign({
          op: "add_member_device",
          account_id: "member",
          peer_key: peers[1]!,
          device_pub: auro.prep.k_gw,
          label: "laptop",
        }),
      )
    ).ok,
  ).toBe(true);
  return { auro, service, effects, log, peers, binding: auro.authority.current()!.binding! };
}

function discovery(respond: () => Response | Promise<Response>) {
  const received: SignedStatement<"AuroUnlink">[] = [];
  const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (!/^\/v1\/auros\/[0-9a-f]{32}\/unlink$/.test(url.pathname)) {
      return new Response("", { status: 404 });
    }
    // SAFETY: the Discovery client sends the JSON request body as bytes.
    const body = JSON.parse(new TextDecoder().decode(init?.body as Uint8Array)) as {
      unlink: unknown;
    };
    const parsed = parseStatement(body.unlink, "AuroUnlink");
    if (parsed.ok) {
      received.push(parsed.statement);
    }
    return await respond();
  });
  return { fetch, received };
}

const confirmed = () =>
  Response.json({ auro_id: "x", hostname: "studio-k7x2q.auros.example.test", unlinked_at: 1 });

describe("local reset impact", () => {
  it("refuses remote requests and does not initialize cold storage", async () => {
    const store = memoryStore();
    const read = vi.spyOn(store, "read");
    const authority = createAurotroneIdAuthority(store);
    const service = createAurotroneIdService({
      getConfig: () => config,
      getStateDir: () => {
        throw new Error("unexpected state access");
      },
      getGatewayServer: () => undefined,
      log: { info: vi.fn(), warn: vi.fn() },
      createAuthority: async () => authority,
    });
    onTestFinished(() => service.stop());
    for (const channel of ["mailbox", "tunnel", undefined] as const) {
      expect(await service.resetImpact(channel)).toMatchObject({
        ok: false,
        code: "not_local_operator",
      });
    }
    expect(await service.resetImpact("local_operator")).toMatchObject({
      ok: false,
      code: "not_ready",
    });
    expect(read).not.toHaveBeenCalled();
    await authority.load();
    expect(await service.resetImpact("local_operator")).toMatchObject({
      ok: false,
      code: "not_linked",
    });
  });

  it("counts outstanding invites and decisions separately without sweeping or publishing", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const { auro, service } = await auroWithMember();
      const email = "invitee@example.test";
      const invite = await ownerInvite(auro, { email, expiresIn: 60 });
      const other = await ownerInvite(auro, { email: "other@example.test", expiresIn: 60 });
      for (const { cap, proofKey } of [invite, other]) {
        expect(
          await auro.authority.registerInvite({ cap, proofKey }, "local_operator"),
        ).toMatchObject({ ok: true });
      }
      const impact = () => service.resetImpact("local_operator");
      expect(await impact()).toEqual({
        auro_id: auro.auroId,
        hostname: "studio-k7x2q.auros.example.test",
        ownerDevices: 1,
        members: 1,
        memberDevices: 2,
        nodes: 0,
        openInvites: 2,
        pendingApprovals: 0,
        scheduledWork: null,
      });
      const mail = await redemptionMail({
        ...invite,
        auroId: auro.auroId,
        accountId: "invitee",
        email,
      });
      await applyMailboxMessage(mail.message, createMailboxSink(auro.authority, auro.auroId));
      const before = structuredClone(auro.authority.current());
      const write = vi.spyOn(auro.store, "write");
      const fetch = vi.spyOn(globalThis, "fetch");
      expect(await impact()).toMatchObject({ openInvites: 1, pendingApprovals: 1 });
      vi.setSystemTime(invite.cap.body.expires_at * 1000);
      expect(await impact()).toMatchObject({ openInvites: 0, pendingApprovals: 1 });
      vi.setSystemTime((mail.message.received_at + PENDING_REDEMPTION_TTL_SECONDS) * 1000);
      expect(await impact()).toMatchObject({ openInvites: 0, pendingApprovals: 0 });
      expect(auro.authority.current()).toEqual(before);
      expect(write).not.toHaveBeenCalled();
      expect(fetch).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("unlink", () => {
  it("is refused over the tunnel, and changes nothing", async () => {
    const { auro, service } = await auroWithMember();
    const fetch = vi.spyOn(globalThis, "fetch");
    for (const channel of ["tunnel", undefined] as const) {
      expect(await service.unlink.preview(channel)).toMatchObject({
        ok: false,
        code: "not_local_operator",
      });
      expect(await service.unlink.run(channel, auro.auroId)).toMatchObject({
        ok: false,
        code: "not_local_operator",
      });
    }
    expect(fetch).not.toHaveBeenCalled();
    expect(auro.authority.current()?.authority?.members.member).toBeDefined();
    await service.stop();
  });

  it("warns with live counts, then removes everyone and retires the auro at Discovery", async () => {
    const { auro, service, effects, peers, binding } = await auroWithMember();
    const { received } = discovery(confirmed);
    try {
      expect(await service.unlink.preview("local_operator")).toEqual({
        auro_id: auro.auroId,
        hostname: "studio-k7x2q.auros.example.test",
        people: 1,
        devices: 3,
        ownerDevices: 1,
        memberDevices: 2,
        nodes: 0,
      });
      expect(await service.unlink.run("local_operator", auro.auroId)).toMatchObject({
        ok: true,
        unlinked: true,
        hostname: "studio-k7x2q.auros.example.test",
        removed: { people: 1, devices: 3 },
        removal: { devices: 3, connectionsClosed: 3 },
        discovery: "confirmed",
      });
      expect(received).toHaveLength(1);
      expect(await verifyAuroUnlink(received[0]!, binding.body)).toMatchObject({ ok: true });
      expect(effects.closeConnections).toHaveBeenCalledWith(
        expect.arrayContaining([...peers, auro.w1].map((key) => `conn-${key.slice(5, 9)}`)),
      );
      expect(effects.cancelRuns).toHaveBeenCalled();
      const record = auro.authority.current()!;
      expect(record).toMatchObject({ authority: null, binding: null, hostname: null });
      expect(record.auro_id).not.toBe(auro.auroId);
      expect(record.pending_unlinks).toBeUndefined();
      expect(record.discovery.owner_account_id).toBeNull();
      expect(await service.linkSummary()).toEqual({ linked: false });
      expect(await service.unlink.preview("local_operator")).toMatchObject({
        ok: false,
        code: "not_linked",
      });
    } finally {
      await service.stop();
    }
  });

  it("unlinks locally when Discovery is unreachable and sends it when Discovery answers", async () => {
    const { auro, service, binding } = await auroWithMember();
    let up = false;
    const { received } = discovery(() => {
      if (!up) {
        throw new TypeError("fetch failed");
      }
      return confirmed();
    });
    try {
      expect(await service.unlink.run("local_operator", auro.auroId)).toMatchObject({
        ok: true,
        discovery: "pending",
      });
      expect(auro.authority.current()?.authority).toBeNull();
      expect(await service.linkSummary()).toEqual({
        linked: false,
        pendingUnlinks: [{ hostname: "studio-k7x2q.auros.example.test" }],
      });
      await service.stop();
      up = true;
      const restarted = serviceFor(createAurotroneIdAuthority(auro.store), config, auro.stateDir);
      await restarted.service.reconcileRuntimePolicy();
      await vi.waitFor(async () => {
        expect((await auro.store.read())?.pending_unlinks).toBeUndefined();
      });
      expect(received.at(-1)).toEqual(received[0]);
      expect(await verifyAuroUnlink(received[0]!, binding.body)).toMatchObject({ ok: true });
      await restarted.service.stop();
    } finally {
      await service.stop();
    }
  });

  it("returns the committed pending unlink after one deadline despite runtime resumption", async () => {
    const { auro, service } = await auroWithMember();
    const deadlines: AbortController[] = [];
    vi.spyOn(AbortSignal, "timeout").mockImplementation(() => {
      const controller = new AbortController();
      deadlines.push(controller);
      return controller.signal;
    });
    const arrived = Promise.withResolvers<AbortController>();
    const duplicate = Promise.withResolvers<"duplicate">();
    let attempts = 0;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      if (!url.pathname.endsWith(`/auros/${auro.auroId}/unlink`)) {
        return new Response("", { status: 404 });
      }
      attempts += 1;
      if (attempts > 1) {
        duplicate.resolve("duplicate");
      }
      arrived.resolve(deadlines.at(-1)!);
      const signal = init?.signal;
      return await new Promise<Response>((_resolve, reject) => {
        const abort = () => reject(new Error("request aborted", { cause: signal?.reason }));
        if (signal?.aborted) {
          abort();
        } else {
          signal?.addEventListener("abort", abort, { once: true });
        }
      });
    });
    const request = service.unlink.run("local_operator", auro.auroId);
    try {
      const deadline = await arrived.promise;
      await service.reconcileRuntimePolicy();
      deadline.abort(new DOMException("Discovery deadline", "TimeoutError"));
      expect(await Promise.race([request, duplicate.promise])).toMatchObject({
        ok: true,
        discovery: "pending",
      });
      expect(attempts).toBe(1);
      expect(auro.authority.current()?.pending_unlinks).toHaveLength(1);
      expect(auro.authority.current()?.authority).toBeNull();
    } finally {
      await service.stop();
      await request;
    }
  });

  it("treats Discovery's `unlinked` answer to a resend as done", async () => {
    const { auro, service } = await auroWithMember();
    discovery(() =>
      Response.json({ error: { code: "unlinked", message: "unlinked" } }, { status: 410 }),
    );
    try {
      expect(await service.unlink.run("local_operator", auro.auroId)).toMatchObject({
        discovery: "confirmed",
      });
      expect(auro.authority.current()?.pending_unlinks).toBeUndefined();
    } finally {
      await service.stop();
    }
  });

  it("unlinks locally a auro no registration was sent for, and waits once one was", async () => {
    const fetch = vi.spyOn(globalThis, "fetch").mockRejectedValue(new TypeError("fetch failed"));
    const auro = await linkedAuro();
    const { service } = serviceFor(auro.authority, config);
    const sent = await linkedAuro();
    await sent.authority.registrationSending(sent.auroId);
    const next = serviceFor(sent.authority, config);
    try {
      expect(await service.unlink.run("local_operator", auro.auroId)).toMatchObject({
        ok: true,
        discovery: "local_only",
      });
      expect(fetch).not.toHaveBeenCalled();
      expect(auro.authority.current()?.pending_unlinks).toBeUndefined();
      expect(await service.linkSummary()).toEqual({ linked: false });
      expect(await next.service.unlink.run("local_operator", sent.auroId)).toMatchObject({
        ok: true,
        discovery: "pending",
      });
      expect(await next.service.linkSummary()).toMatchObject({
        pendingUnlinks: [{ hostname: "studio-k7x2q.auros.example.test" }],
      });
    } finally {
      await next.service.stop();
      await service.stop();
    }
  });

  it("does not unlink as local only a auro whose registration is already on its way", async () => {
    const auro = await linkedAuro();
    const racing: { enabled: boolean; discoveryUrl: string; relayUrl?: string } = {
      ...config,
      relayUrl: "https://relay.example.test",
    };
    const { service } = serviceFor(auro.authority, racing);
    const registration = Promise.withResolvers<void>();
    let registered = false;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      if (url.pathname === "/v1/auros" && init?.method === "POST") {
        await registration.promise;
        registered = true;
        return Response.json({ owner_account_id: "owner" });
      }
      return url.pathname.endsWith("/unlink") && registered
        ? confirmed()
        : Response.json({ error: { code: "not_found", message: "x" } }, { status: 404 });
    });
    try {
      const publishing = service.publish("ENROLL-CODE");
      await vi.waitFor(() => expect(globalThis.fetch).toHaveBeenCalledTimes(2));
      delete racing.relayUrl;
      expect(await service.unlink.run("local_operator", auro.auroId)).toMatchObject({
        ok: true,
        discovery: "refused",
        discoveryCode: "not_found",
      });
      registration.resolve();
      await publishing;
      expect(registered).toBe(true);
      expect(await service.linkSummary()).toMatchObject({
        pendingUnlinks: [{ hostname: "studio-k7x2q.auros.example.test", refused: "not_found" }],
      });
    } finally {
      registration.resolve();
      await service.stop();
    }
  });

  it("marks a registration sent only when one is sent, for the auro still linked", async () => {
    const racing: { enabled: boolean; discoveryUrl: string; relayUrl?: string } = {
      ...config,
      relayUrl: "https://relay.example.test",
    };
    const lookup = Promise.withResolvers<void>();
    const paths: string[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      paths.push(`${init?.method ?? "GET"} ${url.pathname}`);
      if (paths.length > 1 && url.pathname.endsWith("/registration")) {
        await lookup.promise;
      }
      return Response.json({ error: { code: "not_found", message: "x" } }, { status: 404 });
    });
    const auro = await linkedAuro();
    const { service } = serviceFor(auro.authority, racing);
    try {
      expect(await service.publish()).toMatchObject({ state: "needs_enrollment_code" });
      const publishing = service.publish("ENROLL-CODE");
      await vi.waitFor(() => expect(paths).toHaveLength(2));
      delete racing.relayUrl;
      expect(await service.unlink.run("local_operator", auro.auroId)).toMatchObject({
        discovery: "local_only",
      });
      lookup.resolve();
      expect(await publishing).toMatchObject({ state: "failed", code: "auro_changed" });
      expect(paths.filter((path) => path === "POST /v1/auros")).toEqual([]);
    } finally {
      lookup.resolve();
      await service.stop();
    }
  });

  it("unlinks only the auro whose warning was confirmed", async () => {
    const { auro, service } = await auroWithMember();
    const fetch = vi.spyOn(globalThis, "fetch");
    try {
      expect(await service.unlink.run("local_operator", "f".repeat(32))).toMatchObject({
        ok: false,
        code: "auro_changed",
      });
      expect(fetch).not.toHaveBeenCalled();
      expect(auro.authority.current()?.authority?.members.member).toBeDefined();
    } finally {
      await service.stop();
    }
  });

  it("keeps a refused unlink, reports it, and never sends it again", async () => {
    const { auro, service } = await auroWithMember();
    const { fetch } = discovery(() =>
      Response.json({ error: { code: "invalid_statement", message: "x" } }, { status: 400 }),
    );
    try {
      expect(await service.unlink.run("local_operator", auro.auroId)).toMatchObject({
        ok: true,
        discovery: "refused",
        discoveryCode: "invalid_statement",
      });
      expect(await service.linkSummary()).toEqual({
        linked: false,
        pendingUnlinks: [
          { hostname: "studio-k7x2q.auros.example.test", refused: "invalid_statement" },
        ],
      });
      const sent = fetch.mock.calls.length;
      await service.reconcileRuntimePolicy();
      expect(fetch.mock.calls.length).toBe(sent);
    } finally {
      await service.stop();
    }
  });

  it("still sends the unlink and restarts remote access when removing someone fails", async () => {
    const { auro, service, effects } = await auroWithMember();
    if (!effects.cancelRuns) {
      throw new Error("serviceFor provides cancelRuns");
    }
    vi.mocked(effects.cancelRuns).mockRejectedValue(new Error("runs stuck"));
    const { received } = discovery(confirmed);
    try {
      expect(await service.unlink.run("local_operator", auro.auroId)).toMatchObject({
        ok: true,
        discovery: "confirmed",
        followUpError: expect.stringContaining("runs stuck"),
      });
      expect(received).toHaveLength(1);
      expect(service.status()).toMatchObject({ state: "unconfigured" });
    } finally {
      await service.stop();
    }
  });

  it("drops publication progress for the unlinked auro that lands afterwards", async () => {
    const { auro, service } = await auroWithMember();
    discovery(confirmed);
    try {
      await service.unlink.run("local_operator", auro.auroId);
      await auro.authority.recordDiscovery(
        { owner_account_id: "owner", published_binding_seq: 1 },
        auro.auroId,
      );
      expect(auro.authority.current()?.discovery.owner_account_id).toBeNull();
    } finally {
      await service.stop();
    }
  });

  it("still shows an unconfirmed unlink after this computer is linked again", async () => {
    const { auro, service } = await auroWithMember();
    discovery(() => {
      throw new TypeError("fetch failed");
    });
    try {
      await service.unlink.run("local_operator", auro.auroId);
      const pending = auro.authority.current()!.pending_unlinks!;
      await service.stop();
      const relinked = await linkedAuro();
      await relinked.store.write({ ...relinked.authority.current()!, pending_unlinks: pending });
      const next = serviceFor(createAurotroneIdAuthority(relinked.store), { enabled: true });
      expect(await next.service.linkSummary()).toMatchObject({
        linked: true,
        pendingUnlinks: [{ hostname: "studio-k7x2q.auros.example.test" }],
      });
      await next.service.stop();
    } finally {
      await service.stop();
    }
  });

  it("waits for a moved binding to be published first", async () => {
    const { auro, service } = await auroWithMember();
    const fetch = vi.spyOn(globalThis, "fetch");
    const record = auro.authority.current()!;
    await auro.store.write({
      ...record,
      binding: { ...record.binding!, body: { ...record.binding!.body, binding_seq: 2 } },
    });
    const moved = serviceFor(createAurotroneIdAuthority(auro.store), config, auro.stateDir);
    try {
      expect(await moved.service.unlink.run("local_operator", auro.auroId)).toMatchObject({
        ok: false,
        code: "binding_unpublished",
      });
      expect(fetch).not.toHaveBeenCalled();
      expect((await auro.store.read())?.authority?.members.member).toBeDefined();
    } finally {
      await moved.service.stop();
      await service.stop();
    }
  });
});
