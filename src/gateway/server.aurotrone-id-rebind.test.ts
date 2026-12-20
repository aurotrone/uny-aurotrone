import { once } from "node:events";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import {
  DISCOVERY_SIGNATURE_HEADER,
  formatEd25519PublicKey,
  formatIrohEndpointKey,
  randomBytes,
  signRebind,
  signStatement,
  type RebindPreparation,
} from "../../packages/aurotrone-id-protocol/src/index.js";
import { resolveStateDir } from "../config/state-dir.js";
import { readStoredAuro, writeStoredAuro } from "./aurotrone-id/auro-store.js";
import { linkedAuro, memoryStore } from "./aurotrone-id/aurotrone-id.test-support.js";
import { loadIrohBinding } from "./aurotrone-id/tunnel-child/addon.js";
import { ed25519PublicKeyHex } from "./aurotrone-id/tunnel-child/keyfile.js";
import { aurotroneIdHandlers } from "./server-methods/aurotrone-id.js";
import type { GatewayRequestHandlerOptions } from "./server-methods/types.js";
import { TEST_OPERATOR_CLIENT, openWs } from "./server.auth.test-helpers.js";
import { connectOk, installGatewayTestHooks, rpcReq, withGatewayServer } from "./test-helpers.js";

installGatewayTestHooks({ scope: "suite" });

let hasBinding = true;
try {
  loadIrohBinding();
} catch {
  hasBinding = false;
}

type Recorded = {
  method: string;
  url: string;
  keyid: string | undefined;
  body: { payload?: { event?: string } } | undefined;
};
const recorded: Recorded[] = [];
let discovery: http.Server;
let discoveryUrl: string;
let published: unknown;

beforeAll(async () => {
  discovery = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      const text = Buffer.concat(chunks).toString("utf8");
      recorded.push({
        method: req.method ?? "",
        url: req.url ?? "",
        keyid: /keyid=([^,]+)/.exec(
          String(req.headers[DISCOVERY_SIGNATURE_HEADER.toLowerCase()] ?? ""),
        )?.[1],
        body: text ? JSON.parse(text) : undefined,
      });
      if (req.url?.endsWith("/published-descriptor")) {
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify({ descriptor: published }));
        return;
      }
      if (req.url?.includes("/mailbox") && req.method === "GET") {
        setTimeout(() => res.end(JSON.stringify({ messages: [], cursor: "c0" })), 500);
        return;
      }
      res.statusCode = 204;
      res.end();
    });
  });
  discovery.listen(0, "127.0.0.1");
  await once(discovery, "listening");
  discoveryUrl = `http://127.0.0.1:${(discovery.address() as AddressInfo).port}`;
});

afterAll(() => {
  discovery.close();
});

const keyDir = () => path.join(resolveStateDir(), "aurotrone-id");
const fileKey = (name: string) => fs.readFileSync(path.join(keyDir(), name));

async function storeAuroWithLostKeys() {
  const store = memoryStore();
  const auro = await linkedAuro(store);
  await auro.authority.recordDiscovery({
    owner_account_id: "acct-owner",
    published_binding_seq: 1,
  });
  await writeStoredAuro((await store.read())!);
  fs.rmSync(keyDir(), { recursive: true, force: true });
  const record = (await store.read())!;
  const binding = await signStatement(
    "ServerBinding",
    {
      ...record.binding!.body,
      k_srv: formatIrohEndpointKey(randomBytes(32)),
      k_gw: formatEd25519PublicKey(randomBytes(32)),
      binding_seq: 4,
    },
    auro.root,
  );
  published = {
    v: 1,
    auro_id: auro.auroId,
    transport: "iroh",
    relay_url: "http://127.0.0.1:9/",
    root_pub: record.authority!.anchor.root_pub,
    binding,
    published_at: Math.floor(Date.now() / 1000),
  };
  return { auro, kit: auro.kit };
}

async function withAurotroneIdGateway(
  run: (call: (method: string, params?: unknown) => Promise<any>) => Promise<void>,
) {
  const { writeConfigFile } = await import("../config/config.js");
  await writeConfigFile({
    gateway: {
      aurotroneId: { enabled: true, relayUrl: "http://127.0.0.1:9/", discoveryUrl },
    },
  });
  await withGatewayServer(async ({ port }) => {
    const ws = await openWs(port);
    try {
      await connectOk(ws, { client: TEST_OPERATOR_CLIENT });
      await run(async (method, params = {}) => {
        const res = await rpcReq(ws, method, params);
        return res.ok ? res.payload : { refused: (res.error?.details as { code?: string })?.code };
      });
    } finally {
      ws.close();
    }
  });
}

describe.skipIf(!hasBinding)("Aurotrone ID re-bind", () => {
  test("id-e2e: re-bind over the tunnel is refused; direct loopback succeeds", async () => {
    const { auro, kit } = await storeAuroWithLostKeys();

    let refusal: string | undefined;
    await aurotroneIdHandlers["aurotroneId.authority"]!({
      params: { action: "rebind_prepare" },
      client: { internal: { isLocalClient: true, aurotroneIdPeerKey: auro.w1 } },
      respond: (_ok: boolean, _payload: unknown, error?: { details?: { code?: string } }) => {
        refusal = error?.details?.code;
      },
      context: {
        aurotroneIdService: { rebind: async () => ({ ok: true }) },
        getRuntimeConfig: () => ({ gateway: { aurotroneId: { enabled: true } } }),
      },
    } as unknown as GatewayRequestHandlerOptions);
    expect(refusal).toBe("not_local_operator");

    await withAurotroneIdGateway(async (call) => {
      expect((await call("aurotroneId.status")).status).toMatchObject({ state: "keys_refused" });
      const prep = (await call("aurotroneId.authority", {
        action: "rebind_prepare",
        code: "LINK-CODE",
      })) as RebindPreparation;
      expect(prep).toMatchObject({ binding_seq: 2, current: { binding_seq: 1 } });
      expect(recorded.find((r) => r.url.endsWith("/published-descriptor"))).toMatchObject({
        keyid: prep.k_gw,
        body: { code: "LINK-CODE" },
      });
      expect(await call("aurotroneId.authority", { action: "rebind_prepare" })).toMatchObject({
        k_srv: prep.k_srv,
        k_gw: prep.k_gw,
      });
      const signed = await signRebind(prep, kit);
      if (!signed.ok) {
        throw new Error(`kit refused: ${signed.code}`);
      }
      expect(signed.binding.body.binding_seq).toBe(5);
      recorded.length = 0;
      const [committed, cancelled] = await Promise.all([
        call("aurotroneId.authority", {
          action: "rebind_commit",
          binding: signed.binding,
          code: "LINK-CODE",
        }),
        call("aurotroneId.authority", { action: "rebind_cancel" }),
      ]);
      expect(committed).toMatchObject({ ok: true, bindingSeq: 5 });
      expect(cancelled).toMatchObject({ ok: true });

      await expect
        .poll(async () => (await call("aurotroneId.status")).status, { timeout: 20_000 })
        .toMatchObject({ state: "on", tunnel: { state: "running", endpointKey: prep.k_srv } });
      expect(`ed25519:${ed25519PublicKeyHex(fileKey("gateway.key"))}`).toBe(prep.k_gw);
      expect(`iroh:${ed25519PublicKeyHex(fileKey("endpoint.key"))}`).toBe(prep.k_srv);
      expect(fs.existsSync(path.join(keyDir(), "gateway.key.next"))).toBe(false);
      expect(fs.existsSync(path.join(keyDir(), "endpoint.key.next"))).toBe(false);

      await expect
        .poll(() => recorded.find((r) => r.method === "PUT" && r.url.endsWith("/descriptor")), {
          timeout: 10_000,
        })
        .toMatchObject({
          keyid: prep.k_gw,
          body: {
            descriptor: {
              binding: { body: { binding_seq: 5, k_srv: prep.k_srv, k_gw: prep.k_gw } },
            },
            snapshot: { signer: prep.k_gw, body: { binding_seq: 5 } },
            code: "LINK-CODE",
          },
        });
      await expect
        .poll(() => recorded.find((r) => r.body?.payload?.event === "rebind"), { timeout: 10_000 })
        .toMatchObject({ keyid: prep.k_gw, body: { to: "owners", payload: { ref: "5" } } });
      await call("aurotroneId.authority", { action: "publish" });
      expect(recorded.filter((r) => r.body?.payload?.event === "rebind")).toHaveLength(1);

      const stored = await readStoredAuro();
      expect(stored?.authority?.seq).toBe(auro.authority.current()?.authority?.seq);
      expect(stored?.discovery.published_binding_seq).toBe(5);
    });
  }, 60_000);

  test("id-e2e: a crash after the re-bind commit finishes promotion on the next start", async () => {
    const { kit } = await storeAuroWithLostKeys();
    let prep!: RebindPreparation;
    await withAurotroneIdGateway(async (call) => {
      prep = await call("aurotroneId.authority", { action: "rebind_prepare", code: "LINK-CODE" });
    });
    const signed = await signRebind(prep, kit);
    if (!signed.ok) {
      throw new Error("kit refused");
    }
    const record = (await readStoredAuro())!;
    await writeStoredAuro({ ...record, binding: signed.binding });
    expect(fs.existsSync(path.join(keyDir(), "gateway.key.next"))).toBe(true);

    await withAurotroneIdGateway(async (call) => {
      await expect
        .poll(async () => (await call("aurotroneId.status")).status, { timeout: 20_000 })
        .toMatchObject({ state: "on", tunnel: { state: "running", endpointKey: prep.k_srv } });
      expect(`ed25519:${ed25519PublicKeyHex(fileKey("gateway.key"))}`).toBe(prep.k_gw);
    });
  }, 60_000);
});
