import {
  parseStatement,
  verifyOwnerStatement,
  type AuthorityState,
  type Ed25519PublicKey,
  type IrohEndpointKey,
  type SignedStatement,
} from "../../../packages/aurotrone-id-protocol/src/index.js";
import type { StoredAuro } from "./auro-store.js";

export type BindingRefusal = { ok: false; code: string; detail: string };

export type ExpectedBinding = {
  kSrv: IrohEndpointKey;
  kGw: Ed25519PublicKey;
  bindingSeq: number;
};

export async function verifyBinding(
  state: AuthorityState,
  input: unknown,
  record: StoredAuro,
  expected: ExpectedBinding,
  now: number,
): Promise<{ ok: true; statement: SignedStatement<"ServerBinding"> } | BindingRefusal> {
  const parsed = parseStatement(input, "ServerBinding");
  if (!parsed.ok) {
    return { ok: false, code: "malformed", detail: parsed.detail };
  }
  const verified = await verifyOwnerStatement(parsed.statement, state.anchor, { now });
  if (!verified.ok) {
    return { ok: false, code: verified.code, detail: verified.detail };
  }
  const body = parsed.statement.body;
  if (
    body.auro_id !== record.auro_id ||
    body.hostname !== record.hostname ||
    body.k_srv !== expected.kSrv ||
    body.k_gw !== expected.kGw ||
    body.binding_seq !== expected.bindingSeq
  ) {
    return { ok: false, code: "target_mismatch", detail: "binding does not name this auro's keys" };
  }
  return { ok: true, statement: parsed.statement };
}
