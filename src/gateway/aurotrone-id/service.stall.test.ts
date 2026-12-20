import { afterEach, describe, expect, it, vi } from "vitest";
import type { GatewayAurotroneIdConfig } from "../../config/types.gateway.js";
import { linkedAuro } from "./aurotrone-id.test-support.js";
import { createAurotroneIdService } from "./service.js";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("Aurotrone ID lifecycle with a stalled Discovery", () => {
  it("turns off while a publication request never finishes, and cancels it", async () => {
    const auro = await linkedAuro();
    await auro.authority.recordDiscovery({
      owner_account_id: "acct-owner",
      published_binding_seq: 1,
    });
    const cancelled: unknown[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(
      async (_url, init) =>
        await new Promise<Response>((_resolve, reject) => {
          const signal = init?.signal;
          signal?.addEventListener("abort", () => {
            cancelled.push(signal.reason);
            reject(new Error("aborted"));
          });
        }),
    );
    let config: GatewayAurotroneIdConfig = {
      enabled: true,
      relayUrl: "https://relay.example.test",
      discoveryUrl: "https://discovery.example.test",
    };
    const service = createAurotroneIdService({
      getConfig: () => config,
      getStateDir: () => auro.stateDir,
      getGatewayServer: () => undefined,
      log: { info: vi.fn(), warn: vi.fn() },
      createAuthority: async () => auro.authority,
    });
    service.bindEffects(async () => ({
      captureConnections: () => [],
      closeConnections: () => {},
      revokeDeviceTokens: async (tokens) => [...tokens],
    }));
    await service.reconcileRuntimePolicy();
    await vi.waitFor(() => expect(globalThis.fetch).toHaveBeenCalled());

    config = { enabled: false };
    await service.reconcileRuntimePolicy();
    expect(service.status()).toEqual({ state: "off" });
    await vi.waitFor(() => expect(cancelled.length).toBeGreaterThan(0));
  }, 10_000);
});
