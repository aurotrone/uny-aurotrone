import { afterEach, describe, expect, it, vi } from "vitest";
import {
  deviceMailRoute,
  signDiscoveryRequest,
  type DeviceMailRequest,
} from "../../../packages/aurotrone-id-protocol/src/index.js";
import { handleAurotroneIdDeviceMail } from "../server-methods/aurotrone-id-device-mail.js";
import type { GatewayRequestHandlerOptions } from "../server-methods/types.js";
import { relayDeviceMail } from "./device-mail-relay.js";
import { linkedAuro, nowSeconds, serviceFor } from "./aurotrone-id.test-support.js";

afterEach(() => vi.restoreAllMocks());

describe("owner-device mailbox relay", () => {
  it("forwards the exact D-signed body and certificate, without Gateway signatures", async () => {
    const auro = await linkedAuro();
    const body = '{"to":"owners","payload": {"kind":"enrollment"}}';
    const route = deviceMailRoute("send", auro.auroId, "0");
    const signature = await signDiscoveryRequest(
      { ...route, body: new TextEncoder().encode(body), ts: nowSeconds() },
      auro.device,
    );
    const request: DeviceMailRequest = {
      operation: "send",
      body,
      after: "0",
      signature,
      idToken: "test-id-token",
      certificate: auro.cert,
    };
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(Response.json({ sent: true }));
    expect(
      await relayDeviceMail({
        baseUrl: "https://discovery.test/",
        auroId: auro.auroId,
        request,
        activeCertificates: [auro.cert],
        stillAuthorized: async () => true,
      }),
    ).toEqual({ status: 200, body: '{"sent":true}' });
    expect(fetchMock).toHaveBeenCalledWith(
      `https://discovery.test${route.path}`,
      expect.objectContaining({
        method: "POST",
        body,
        redirect: "error",
        headers: expect.objectContaining({
          "aurotrone-signature": signature,
          "aurotrone-owner-certificate": JSON.stringify(auro.cert),
        }),
      }),
    );
    for (const invalid of [
      { ...request, operation: "https://evil.test" },
      { ...request, after: "0&auro_id=other" },
      { ...request, body: body + " " },
      { ...request, idToken: "" },
    ]) {
      await expect(
        relayDeviceMail({
          baseUrl: "https://discovery.test",
          auroId: auro.auroId,
          request: invalid as DeviceMailRequest,
          activeCertificates: [auro.cert],
          stillAuthorized: async () => true,
        }),
      ).rejects.toThrow();
    }
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await expect(
      relayDeviceMail({
        baseUrl: "https://discovery.test",
        auroId: auro.auroId,
        request,
        activeCertificates: [],
        stillAuthorized: async () => true,
      }),
    ).rejects.toThrow();
    await expect(
      relayDeviceMail({
        baseUrl: "https://discovery.test",
        auroId: auro.auroId,
        request,
        activeCertificates: [auro.cert],
        stillAuthorized: async () => false,
      }),
    ).rejects.toThrow("no longer active");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("returns approval context only to direct loopback or an active owner, never a member", async () => {
    const auro = await linkedAuro();
    const { service } = serviceFor(auro.authority);
    try {
      for (const [internal, allowed] of [
        [{ isLocalClient: true }, true],
        [{ isLocalClient: true, aurotroneIdPeerKey: auro.w1 }, true],
        [{ isLocalClient: true, aurotroneIdPeerKey: `iroh:${"00".repeat(32)}` }, false],
        [{ isLocalClient: false }, false],
      ] as const) {
        const respond = vi.fn();
        await handleAurotroneIdDeviceMail(
          {
            params: { operation: "context" },
            client: { internal },
            respond,
          } as unknown as GatewayRequestHandlerOptions,
          service,
        );
        expect(respond.mock.lastCall?.[0]).toBe(allowed);
        if (!allowed) {
          expect(respond.mock.lastCall?.[1]).toBeUndefined();
        }
      }
    } finally {
      await service.stop();
    }
  });

  it("gates both context and mailbox to current owners and withholds a late revoked response", async () => {
    const auro = await linkedAuro();
    const { service } = serviceFor(auro.authority);
    let active = false;
    vi.spyOn(service, "prepareOwnerClientCheck").mockResolvedValue(() => active);
    const respond = vi.fn();
    const options = {
      params: { operation: "context" },
      client: { internal: { isLocalClient: true } },
      context: {
        aurotroneIdService: service,
        getRuntimeConfig: () => ({
          gateway: { aurotroneId: { discoveryUrl: "https://discovery.test" } },
        }),
      },
      respond,
    } as unknown as GatewayRequestHandlerOptions;
    try {
      await handleAurotroneIdDeviceMail(options, service);
      expect(respond.mock.lastCall?.[0]).toBe(false);
      active = true;
      await handleAurotroneIdDeviceMail(options, service);
      expect(respond.mock.lastCall?.[1]).toMatchObject({
        binding: auro.authority.current()?.binding,
      });
      const route = deviceMailRoute("receive", auro.auroId, "0");
      const signature = await signDiscoveryRequest(
        { ...route, body: new Uint8Array(), ts: nowSeconds() },
        auro.device,
      );
      options.params = {
        operation: "receive",
        after: "0",
        body: "",
        idToken: "test-token",
        signature,
        certificate: auro.cert,
      };
      vi.spyOn(globalThis, "fetch").mockImplementation(async () => {
        active = false;
        return Response.json({ private: "mail" });
      });
      await handleAurotroneIdDeviceMail(options, service);
      expect(respond.mock.lastCall?.[0]).toBe(false);
      expect(respond.mock.lastCall?.[1]).toBeUndefined();
      active = true;
      const before = await service.linkStatus();
      let revoked = false;
      vi.spyOn(service, "linkStatus").mockImplementation(
        async () =>
          ({ ...before, ownerDevices: revoked ? [] : before.ownerDevices }) as typeof before,
      );
      vi.mocked(fetch).mockImplementation(async () => {
        revoked = true;
        return Response.json({ private: "mail" });
      });
      await handleAurotroneIdDeviceMail(options, service);
      expect(respond.mock.lastCall?.[0]).toBe(false);
    } finally {
      await service.stop();
    }
  });
});
