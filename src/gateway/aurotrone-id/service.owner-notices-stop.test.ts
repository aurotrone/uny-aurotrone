import { describe, expect, it, vi } from "vitest";
import {
  formatIrohEndpointKey,
  randomBytes,
} from "../../../packages/aurotrone-id-protocol/src/index.js";
import type { GatewayAurotroneIdConfig } from "../../config/types.gateway.js";
import { linkedAuro, serviceFor } from "./aurotrone-id.test-support.js";

const noticeImport = vi.hoisted(() => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { gate, release, send: vi.fn(async () => {}) };
});
vi.mock("./owner-notices.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./owner-notices.js")>();
  await noticeImport.gate;
  return { ...actual, sendOwnerNotices: noticeImport.send };
});

describe("Aurotrone ID owner notices", () => {
  it("sends nothing when remote access is turned off while the notice is prepared", async () => {
    const auro = await linkedAuro();
    const config: GatewayAurotroneIdConfig = { enabled: true };
    const { service } = serviceFor(auro.authority, config);
    const added = await service.submitStatement(
      "local_operator",
      await auro.sign({
        op: "add",
        account_id: "acct-bob",
        role: "operator",
        peer_keys: [formatIrohEndpointKey(randomBytes(32))],
        invite_id: null,
      }),
    );
    expect(added).toMatchObject({ ok: true });

    config.enabled = false;
    await service.reconcileRuntimePolicy();
    noticeImport.release();
    await import("./owner-notices.js");
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 0);
    });

    expect(noticeImport.send).not.toHaveBeenCalled();
  });
});
