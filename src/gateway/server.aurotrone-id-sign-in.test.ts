import { describe, expect, test } from "vitest";
import { WebSocket } from "ws";
import { ConnectErrorDetailCodes } from "../../packages/gateway-protocol/src/connect-error-details.js";
import { GATEWAY_OWNER_PROFILE_ID } from "../../packages/gateway-protocol/src/schema/users.js";
import { resolveAurotroneIdSignInRoute } from "./aurotrone-id/channel.js";
import { aurotroneIdHandlers } from "./server-methods/aurotrone-id.js";
import type { GatewayRequestHandlerOptions } from "./server-methods/types.js";
import { TEST_OPERATOR_CLIENT, openWs } from "./server.auth.test-helpers.js";
import {
  connectOk,
  connectReq,
  installGatewayTestHooks,
  rpcReq,
  withGatewayServer,
} from "./test-helpers.js";

installGatewayTestHooks({ scope: "suite" });

const AUROTRONE_ID = {
  enabled: true,
  issuerUrl: "https://issuer.example.test/api/auth",
  clientId: "control-ui",
};
const LOOPBACK_REDIRECT = "http://127.0.0.1:18789/aurotrone-id/callback";

async function withAurotroneIdGateway(run: (port: number) => Promise<void>) {
  const { writeConfigFile } = await import("../config/config.js");
  await writeConfigFile({ gateway: { aurotroneId: AUROTRONE_ID } });
  await withGatewayServer(async ({ port }) => run(port));
}

async function authorityRefusal(
  client: unknown,
  params: Record<string, unknown>,
  aurotroneId: Record<string, unknown> = AUROTRONE_ID,
  method: "aurotroneId.authority" | "aurotroneId.account" = "aurotroneId.authority",
) {
  let refusal: string | undefined;
  await aurotroneIdHandlers[method]!({
    params,
    client,
    respond: (_ok: boolean, _payload: unknown, error?: { details?: { code?: string } }) => {
      refusal = error?.details?.code;
    },
    context: {
      aurotroneIdService: {},
      getRuntimeConfig: () => ({ gateway: { aurotroneId } }),
      logGateway: { info: () => {}, warn: () => {} },
    },
  } as unknown as GatewayRequestHandlerOptions);
  return refusal;
}

const personal = {
  connect: { role: "operator", scopes: ["operator.read"] },
  internal: { authenticatedOperator: true },
  authenticatedUserProfile: { profileId: "profile-josh" },
};

async function beginSignIn(ws: Awaited<ReturnType<typeof openWs>>, redirectUri: string) {
  const res = await rpcReq(ws, "aurotroneId.authority", { action: "account_begin", redirectUri });
  return res.ok ? undefined : (res.error?.details as { code?: string } | undefined)?.code;
}

describe("Aurotrone ID sign-in locality", () => {
  test("refuses a browser on a hostile Origin before any method runs", async () => {
    await withAurotroneIdGateway(async (port) => {
      const ws = await openWs(port, { origin: "https://evil.example.test" });
      try {
        const res = await connectReq(ws, { client: TEST_OPERATOR_CLIENT, device: null });
        expect(res.ok).toBe(false);
        expect((res.error?.details as { code?: string } | undefined)?.code).toBe(
          ConnectErrorDetailCodes.CONTROL_UI_ORIGIN_NOT_ALLOWED,
        );
      } finally {
        ws.close();
      }
    });
  });

  test("refuses a proxied connection from loopback at the upgrade", async () => {
    await withAurotroneIdGateway(async (port) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}`, {
        headers: { "x-forwarded-for": "192.168.1.20" },
      });
      ws.on("error", () => {});
      const outcome = await new Promise<number | "open">((resolve) => {
        ws.on("unexpected-response", (_req, res) => resolve(res.statusCode ?? 0));
        ws.on("open", () => resolve("open"));
      });
      ws.terminate();
      expect(outcome).toBe(403);
    });
  });

  test("keeps the issuer's redirect on loopback for the direct-loopback operator", async () => {
    await withAurotroneIdGateway(async (port) => {
      const ws = await openWs(port);
      try {
        await connectOk(ws, { client: TEST_OPERATOR_CLIENT });
        for (const redirectUri of [
          "http://192.168.1.20:18789/aurotrone-id/callback",
          "https://studio-k7x2q.crabd.xyz/aurotrone-id/callback",
        ]) {
          expect(await beginSignIn(ws, redirectUri)).toBe("malformed");
        }
      } finally {
        ws.close();
      }
    });
  });

  test.each([
    [
      "relayed by the tunnel",
      { isLocalClient: true, aurotroneIdPeerKey: `iroh:${"cd".repeat(32)}` },
    ],
    ["on the LAN", {}],
  ])("refuses a client %s", async (_name, internal) => {
    let refusal: string | undefined;
    await aurotroneIdHandlers["aurotroneId.authority"]!({
      params: { action: "account_begin", redirectUri: LOOPBACK_REDIRECT },
      client: { internal },
      respond: (_ok: boolean, _payload: unknown, error?: { details?: { code?: string } }) => {
        refusal = error?.details?.code;
      },
      context: {
        aurotroneIdService: {},
        getRuntimeConfig: () => ({ gateway: { aurotroneId: AUROTRONE_ID } }),
      },
    } as unknown as GatewayRequestHandlerOptions);
    expect(refusal).toBe("not_local_operator");
  });
});

describe("Aurotrone ID sign-in over a personal sign-in", () => {
  test("reaches the account method with read scope, while authority writes need admin", async () => {
    await withAurotroneIdGateway(async (port) => {
      const ws = await openWs(port);
      try {
        await connectOk(ws, { client: TEST_OPERATOR_CLIENT, scopes: ["operator.read"] });
        const account = await rpcReq(ws, "aurotroneId.account", { action: "device_begin" });
        expect((account.error?.details as { code?: string } | undefined)?.code).toBe(
          "not_personal_connection",
        );
        const authority = await rpcReq(ws, "aurotroneId.authority", { action: "account_begin" });
        expect(authority.ok).toBe(false);
        expect((authority.error?.details as { code?: string } | undefined)?.code).toBe(
          "MISSING_SCOPE",
        );
      } finally {
        ws.close();
      }
    });
  });

  test.each([
    ["the direct-loopback operator", { internal: { isLocalClient: true } }, "popup"],
    ["a verified personal profile", personal, "device"],
    [
      "a shared token or password (the shared owner profile)",
      { ...personal, authenticatedUserProfile: { profileId: GATEWAY_OWNER_PROFILE_ID } },
      null,
    ],
    ["a connection without a profile", { ...personal, authenticatedUserProfile: undefined }, null],
    [
      "an Aurotrone ID member over the tunnel",
      {
        ...personal,
        internal: { ...personal.internal, aurotroneIdPeerKey: `iroh:${"ab".repeat(32)}` },
      },
      null,
    ],
    [
      "a host-bound remote ingress grant",
      { ...personal, internal: { ...personal.internal, remoteIngressPrincipal: {} } },
      null,
    ],
    ["a node", { ...personal, connect: { role: "node" } }, null],
  ])("routes %s", (_name, client, route) => {
    expect(resolveAurotroneIdSignInRoute(client as never)).toBe(route);
  });

  test("starts a device sign-in only for a personal connection, never the loopback popup", async () => {
    const unconfigured = { enabled: true };
    expect(
      await authorityRefusal(
        personal,
        { action: "device_begin" },
        unconfigured,
        "aurotroneId.account",
      ),
    ).toBe("unconfigured");
    for (const client of [
      { ...personal, authenticatedUserProfile: { profileId: GATEWAY_OWNER_PROFILE_ID } },
      {
        ...personal,
        internal: { ...personal.internal, aurotroneIdPeerKey: `iroh:${"ab".repeat(32)}` },
      },
      { internal: { isLocalClient: true } },
      { internal: {} },
    ]) {
      for (const action of ["device_begin", "device_poll"]) {
        expect(await authorityRefusal(client, { action }, AUROTRONE_ID, "aurotroneId.account")).toBe(
          "not_personal_connection",
        );
      }
    }
    for (const action of ["account_begin", "account_complete"]) {
      expect(await authorityRefusal(personal, { action, redirectUri: LOOPBACK_REDIRECT })).toBe(
        "not_local_operator",
      );
    }
    expect(await authorityRefusal(personal, { action: "account_link_code" })).toBe("not_admin");
  });

  test("is unavailable while the Aurotrone ID Labs switch is off", async () => {
    let error: { code?: string; message?: string } | undefined;
    await aurotroneIdHandlers["aurotroneId.account"]!({
      params: { action: "device_begin" },
      client: personal,
      respond: (_ok: boolean, _payload: unknown, shape?: { code?: string; message?: string }) => {
        error = shape;
      },
      context: {
        aurotroneIdService: {},
        getRuntimeConfig: () => ({ gateway: { aurotroneId: { ...AUROTRONE_ID, enabled: false } } }),
      },
    } as unknown as GatewayRequestHandlerOptions);
    expect(error?.message).toBe("Aurotrone ID is off");
  });
});
