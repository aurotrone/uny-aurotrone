import {
  base64urlToBytes,
  bytesToBase64url,
  bytesToHex,
  concatBytes,
  equalBytes,
  hexToBytes,
  utf8,
  type Bytes,
} from "./bytes.js";
import { hmacSha256, sha256 } from "./crypto.js";
import { INVITE_SECRET_BYTES, inviteSecretHash } from "./invites.js";
import { canonicalize } from "./jcs.js";
import {
  isAuroId,
  isKeyFingerprint,
  isRandomId,
  type IrohEndpointKey,
  type KeyFingerprint,
} from "./keys.js";
import type {
  NodeInviteCapBody,
  NodeRedemptionBody,
  SignedStatement,
  UnixSeconds,
} from "./statements/types.js";
import { failure, verifyNodeRedemptionSignature, type VerifyResult } from "./statements/verify.js";

export const DEFAULT_NODE_INVITE_LIFETIME_SECONDS = 600;
export const MAX_NODE_INVITE_LIFETIME_SECONDS = 3600;

export async function nodeVerificationCode(
  parts: Pick<NodeRedemptionBody, "auro_id" | "invite_id" | "peer_key" | "description">,
): Promise<string> {
  const { auro_id, invite_id, peer_key, description } = parts;
  const digest = await sha256(
    concatBytes(
      utf8("aurotrone/node-verification-code/v1\0"),
      utf8(canonicalize({ auro_id, invite_id, peer_key, description })),
    ),
  );
  const value = new DataView(digest.buffer, digest.byteOffset, digest.byteLength).getUint32(
    0,
    false,
  );
  return String(value % 1_000_000).padStart(6, "0");
}

export type NodeJoinLink = {
  invite_id: string;
  secret: Bytes;
  auro_id: string;
  root_fp: KeyFingerprint;
  hostname: string;
  relay_url: string;
  discovery_url?: string;
};

const HOST_RE =
  /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?::[0-9]{1,5})?$/;
const LINK_FIELDS = ["i", "c", "r", "h", "relay"];

export function isNodeDiscoveryOrigin(value: string): boolean {
  return validRelay(value) && new URL(value).pathname === "/";
}

function validRelay(value: string): boolean {
  if (value.length > 512) {
    return false;
  }
  try {
    const url = new URL(value);
    return (
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash &&
      (url.protocol === "https:" ||
        (url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)))
    );
  } catch {
    return false;
  }
}

export function buildNodeJoinLink(link: NodeJoinLink): string {
  const params = new URLSearchParams({
    i: `${link.invite_id}.${bytesToBase64url(link.secret)}`,
    c: link.auro_id,
    r: link.root_fp.slice(3),
    h: link.hostname,
    relay: link.relay_url,
    ...(link.discovery_url ? { d: link.discovery_url } : {}),
  });
  const result = `aurotrone-node://join#${params}`;
  if (!parseNodeJoinLink(result)) {
    throw new Error("invalid node join link");
  }
  return result;
}

export function parseNodeJoinLink(value: string): NodeJoinLink | null {
  if (value.length > 2048) {
    return null;
  }
  try {
    const url = new URL(value);
    if (
      url.protocol !== "aurotrone-node:" ||
      url.host !== "join" ||
      url.pathname ||
      url.search ||
      url.username ||
      url.password
    ) {
      return null;
    }
    const params = new URLSearchParams(url.hash.slice(1));
    let fieldCount = 0;
    params.forEach(() => {
      fieldCount += 1;
    });
    const optional = params.getAll("d").length;
    if (
      optional > 1 ||
      fieldCount !== LINK_FIELDS.length + optional ||
      LINK_FIELDS.some((field) => params.getAll(field).length !== 1)
    ) {
      return null;
    }
    const parts = (params.get("i") ?? "").split(".");
    const [invite_id, secretText] = parts;
    const auro_id = params.get("c");
    const root_fp = `fp:${params.get("r") ?? ""}`;
    const hostname = params.get("h") ?? "";
    const relay_url = params.get("relay") ?? "";
    const discovery_url = params.get("d") ?? undefined;
    if (
      (discovery_url !== undefined && !isNodeDiscoveryOrigin(discovery_url)) ||
      parts.length !== 2 ||
      !isRandomId(invite_id) ||
      !secretText ||
      !isAuroId(auro_id) ||
      !isKeyFingerprint(root_fp) ||
      !HOST_RE.test(hostname) ||
      !validRelay(relay_url)
    ) {
      return null;
    }
    const secret = base64urlToBytes(secretText);
    if (secret.length !== INVITE_SECRET_BYTES) {
      return null;
    }
    return {
      invite_id,
      secret,
      auro_id,
      root_fp,
      hostname,
      relay_url,
      ...(discovery_url ? { discovery_url: new URL(discovery_url).origin } : {}),
    };
  } catch {
    return null;
  }
}

export type NodeRedemptionProofParts = {
  auro_id: string;
  invite_id: string;
  peer_key: IrohEndpointKey;
};

export async function computeNodeRedemptionProof(
  proofKey: Uint8Array,
  parts: NodeRedemptionProofParts,
): Promise<string> {
  return bytesToHex(
    await hmacSha256(
      proofKey,
      concatBytes(utf8("aurotrone/node-invite-proof/v1\0"), utf8(canonicalize(parts))),
    ),
  );
}

export async function verifyNodeRedemption(
  redemption: SignedStatement<"NodeRedemption">,
  invite: NodeInviteCapBody,
  proofKey: Uint8Array,
  now: UnixSeconds,
): Promise<VerifyResult<"NodeRedemption">> {
  const signed = await verifyNodeRedemptionSignature(redemption);
  if (!signed.ok) {
    return signed;
  }
  const body = redemption.body;
  if (body.auro_id !== invite.auro_id || body.invite_id !== invite.invite_id) {
    return failure("wrong_auro", "redemption is for another auro or invite");
  }
  if (invite.expires_at <= now) {
    return failure("expired", "invite expired");
  }
  if ((await inviteSecretHash(proofKey)) !== invite.secret_hash) {
    return failure("bad_proof", "stored proof key does not match the invite");
  }
  const expected = await computeNodeRedemptionProof(proofKey, {
    auro_id: body.auro_id,
    invite_id: body.invite_id,
    peer_key: body.peer_key,
  });
  if (!equalBytes(hexToBytes(expected), hexToBytes(body.proof))) {
    return failure("bad_proof", "node redemption proof does not verify");
  }
  return signed;
}
