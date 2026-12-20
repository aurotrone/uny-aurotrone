import fs from "node:fs";
import path from "node:path";
import { describe, expect, test } from "vitest";
import { resolveStateDir } from "../config/state-dir.js";
import { writeStoredAuro } from "./aurotrone-id/auro-store.js";
import { linkedAuro, memoryStore } from "./aurotrone-id/aurotrone-id.test-support.js";
import { loadIrohBinding } from "./aurotrone-id/tunnel-child/addon.js";
import { TEST_OPERATOR_CLIENT, openWs } from "./server.auth.test-helpers.js";
import { connectOk, installGatewayTestHooks, rpcReq, withGatewayServer } from "./test-helpers.js";

installGatewayTestHooks({ scope: "suite" });

let hasBinding = true;
try {
  loadIrohBinding();
} catch {
  hasBinding = false;
}

async function storeLinkedAuro(withGatewayKey: boolean) {
  const store = memoryStore();
  const auro = await linkedAuro(store);
  await writeStoredAuro((await store.read())!);
  const keyDir = path.join(resolveStateDir(), "aurotrone-id");
  fs.rmSync(keyDir, { recursive: true, force: true });
  if (withGatewayKey) {
    fs.mkdirSync(keyDir, { recursive: true, mode: 0o700 });
    fs.copyFileSync(
      path.join(auro.stateDir, "aurotrone-id", "gateway.key"),
      path.join(keyDir, "gateway.key"),
    );
  }
  return keyDir;
}

async function withAurotroneIdGateway(run: (status: () => Promise<unknown>) => Promise<void>) {
  const { writeConfigFile } = await import("../config/config.js");
  await writeConfigFile({
    gateway: {
      aurotroneId: {
        enabled: true,
        relayUrl: "http://127.0.0.1:9/",
        discoveryUrl: "http://127.0.0.1:9",
      },
    },
  });
  await withGatewayServer(async ({ port }) => {
    const ws = await openWs(port);
    try {
      await connectOk(ws, { client: TEST_OPERATOR_CLIENT });
      await run(async () => (await rpcReq(ws, "aurotroneId.status", {})).payload);
      expect((await rpcReq(ws, "health", {})).ok).toBe(true);
    } finally {
      ws.close();
    }
  });
}

describe("Aurotrone ID with lost key files", () => {
  test("id-e2e: a linked Gateway whose Gateway key is gone stays off with keys_missing and creates no key", async () => {
    const keyDir = await storeLinkedAuro(false);
    await withAurotroneIdGateway(async (status) => {
      expect(await status()).toMatchObject({
        status: { state: "keys_refused", key: "gateway", reason: "keys_missing" },
        link: { linked: true },
      });
      expect(fs.existsSync(path.join(keyDir, "gateway.key"))).toBe(false);
      expect(fs.existsSync(path.join(keyDir, "endpoint.key"))).toBe(false);
    });
  });

  test.skipIf(!hasBinding)(
    "id-e2e: a linked Gateway whose endpoint key is gone stays off with keys_missing and creates no key",
    async () => {
      const keyDir = await storeLinkedAuro(true);
      await withAurotroneIdGateway(async (status) => {
        await expect.poll(status, { timeout: 20_000 }).toMatchObject({
          status: { state: "keys_refused", key: "endpoint", reason: "keys_missing" },
        });
        expect(fs.existsSync(path.join(keyDir, "endpoint.key"))).toBe(false);
      });
    },
    40_000,
  );
});
