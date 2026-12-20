import { describe, expect, it } from "vitest";
import type { GatewayAurotroneIdConfig } from "../../config/types.gateway.js";
import { aurotroneIdHandlers } from "../server-methods/aurotrone-id.js";
import type { GatewayRequestHandlerOptions } from "../server-methods/types.js";
import { linkedAuro, serviceFor } from "./aurotrone-id.test-support.js";

const loopback = { internal: { isLocalClient: true } };

describe.each<[string, GatewayAurotroneIdConfig | undefined]>([
  ["absent", undefined],
  ["explicitly off", { enabled: false }],
])("Aurotrone ID methods with the Labs switch %s", (_label, config) => {
  it("refuses people and every authority action and reports no link", async () => {
    const auro = await linkedAuro();
    const { service } = serviceFor(auro.authority, config ?? {});
    const call = async (method: string, params: Record<string, unknown> = {}) => {
      let response: { ok: boolean; payload?: Record<string, unknown> } | undefined;
      await aurotroneIdHandlers[method]!({
        params,
        client: loopback,
        respond: (ok: boolean, payload?: Record<string, unknown>) => {
          response = { ok, payload };
        },
        context: {
          aurotroneIdService: service,
          getRuntimeConfig: () => ({ gateway: { aurotroneId: config } }),
        },
      } as unknown as GatewayRequestHandlerOptions);
      return response!;
    };

    for (const action of ["check_name", "prepare", "commit", "publish", "submit", "device_mail"]) {
      expect((await call("aurotroneId.authority", { action })).ok, action).toBe(false);
    }
    expect((await call("aurotroneId.people")).ok).toBe(false);
    for (const action of ["device_begin", "device_poll"]) {
      expect((await call("aurotroneId.account", { action })).ok, action).toBe(false);
    }
    expect((await call("aurotroneId.status")).payload).toMatchObject({
      status: { state: "off" },
      link: { linked: false },
      owner: false,
    });
  });
});
