import { describe, expect, it } from "vitest";
import {
  formatEd25519PublicKey,
  formatIrohEndpointKey,
  generateEd25519Signer,
  randomBytes,
  signStatement,
  type IrohEndpointKey,
} from "../../../packages/aurotrone-id-protocol/src/index.js";
import { linkedAuro, nowSeconds, TEST_K_SRV } from "./aurotrone-id.test-support.js";
import type { RebindPreparation } from "./rebind-operations.js";

async function staged() {
  return {
    kSrv: formatIrohEndpointKey(randomBytes(32)) as IrohEndpointKey,
    kGw: formatEd25519PublicKey((await generateEd25519Signer()).publicKey),
  };
}

async function signPrepared(prep: RebindPreparation, signer: Parameters<typeof signStatement>[2]) {
  const { current: _current, root_pub: _root, ...body } = prep;
  return signStatement("ServerBinding", { ...body, issued_at: nowSeconds() }, signer);
}

describe("re-bind at the authority", () => {
  it("prepares the next binding_seq for the staged keys and commits nothing", async () => {
    const auro = await linkedAuro();
    const keys = await staged();
    const before = auro.authority.current();
    const prep = await auro.authority.prepareRebind(keys);
    expect(prep).toMatchObject({
      auro_id: auro.auroId,
      hostname: auro.prep.hostname,
      k_srv: keys.kSrv,
      k_gw: keys.kGw,
      binding_seq: 2,
      current: { k_srv: TEST_K_SRV, k_gw: auro.prep.k_gw, binding_seq: 1 },
    });
    expect(auro.authority.current()).toBe(before);
  });

  it("stores an R-signed binding for the staged keys and keeps everyone", async () => {
    const auro = await linkedAuro();
    const keys = await staged();
    const people = auro.authority.current()!.authority;
    const prep = (await auro.authority.prepareRebind(keys)) as RebindPreparation;
    const result = await auro.authority.commitRebind(
      await signPrepared(prep, auro.root),
      "local_operator",
      keys,
    );
    expect(result).toMatchObject({ ok: true, bindingSeq: 2 });
    const record = auro.authority.current()!;
    expect(record.binding?.body).toMatchObject({
      binding_seq: 2,
      k_srv: keys.kSrv,
      k_gw: keys.kGw,
    });
    expect(record.authority).toEqual(people);
  });

  it.each([
    ["over the tunnel", "not_local_operator"],
    ["signed by an owner device", "wrong_signer"],
    ["for other keys", "target_mismatch"],
    ["replacing one key only", "target_mismatch"],
  ] as const)("refuses a commit %s (%s)", async (variant, code) => {
    const auro = await linkedAuro();
    const keys = await staged();
    const prep = (await auro.authority.prepareRebind(keys)) as RebindPreparation;
    const signed = await signPrepared(
      prep,
      variant === "signed by an owner device" ? auro.device : auro.root,
    );
    const expected =
      variant === "for other keys"
        ? await staged()
        : variant === "replacing one key only"
          ? { ...keys, kGw: auro.prep.k_gw }
          : keys;
    const before = auro.authority.current();
    const result = await auro.authority.commitRebind(
      signed,
      variant === "over the tunnel" ? "tunnel" : "local_operator",
      expected,
    );
    expect(result).toMatchObject({ ok: false, code });
    expect(auro.authority.current()).toBe(before);
  });

  it("refuses a second commit of the same binding once it is stored", async () => {
    const auro = await linkedAuro();
    const keys = await staged();
    const prep = (await auro.authority.prepareRebind(keys)) as RebindPreparation;
    const signed = await signPrepared(prep, auro.root);
    expect(await auro.authority.commitRebind(signed, "local_operator", keys)).toMatchObject({
      ok: true,
    });
    expect(await auro.authority.commitRebind(signed, "local_operator", keys)).toMatchObject({
      ok: false,
      code: "target_mismatch",
    });
  });

  it("accepts a binding_seq above the next one (a restored machine) and refuses one at the stored seq", async () => {
    const auro = await linkedAuro();
    const keys = await staged();
    const prep = (await auro.authority.prepareRebind(keys)) as RebindPreparation;
    const atStored = await signPrepared({ ...prep, binding_seq: 1 }, auro.root);
    expect(await auro.authority.commitRebind(atStored, "local_operator", keys)).toMatchObject({
      ok: false,
      code: "rollback",
    });
    const ahead = await signPrepared({ ...prep, binding_seq: 8 }, auro.root);
    expect(await auro.authority.commitRebind(ahead, "local_operator", keys)).toMatchObject({
      ok: true,
      bindingSeq: 8,
    });
  });

  it("refuses a prepare that keeps a bound key", async () => {
    const auro = await linkedAuro();
    expect(
      await auro.authority.prepareRebind({ kSrv: TEST_K_SRV, kGw: (await staged()).kGw }),
    ).toMatchObject({ ok: false, code: "target_mismatch" });
  });
});
