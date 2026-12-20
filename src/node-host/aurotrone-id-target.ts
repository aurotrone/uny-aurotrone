import { isRecord } from "@aurotrone/normalization-core/record-coerce";
import {
  clampFreshnessState,
  isAuroId,
  isEd25519PublicKey,
  isKeyFingerprint,
  isNodeDiscoveryOrigin,
  parseStatement,
  type BindingEvidence,
  type AuroPin,
  type FreshnessState,
  sameGeneration,
} from "../../packages/aurotrone-id-protocol/src/index.js";
import { parseNodeV2Target, type NodeV2Target } from "./aurotrone-id-v2-target.js";

export type NodeV1Target = {
  v?: never;
  hostname: string;
  pin: AuroPin & { auro_id: string };
  evidence: BindingEvidence;
  relayUrl: string;
  discoveryUrl: string;
  freshness?: FreshnessState;
};

export type NodeHostAurotroneIdTarget = NodeV1Target | NodeV2Target;
export type SavedNodeV1Target = Omit<NodeV1Target, "discoveryUrl"> & {
  discoveryUrl?: string;
};

export type SavedNodeHostAurotroneIdTarget = SavedNodeV1Target | NodeV2Target;

export function parseNodeHostAurotroneIdTarget(value: unknown): NodeHostAurotroneIdTarget {
  return dialableNodeHostAurotroneIdTarget(parseSavedNodeHostAurotroneIdTarget(value));
}

export function dialableNodeHostAurotroneIdTarget(
  target: SavedNodeHostAurotroneIdTarget,
): NodeHostAurotroneIdTarget {
  const { discoveryUrl } = target;
  if (discoveryUrl === undefined) {
    throw new Error(
      "Aurotrone ID Discovery origin is missing; ask the owner to remove this node on the Access page, then re-join this node with a new link and --discovery-url",
    );
  }
  return { ...target, discoveryUrl };
}

export function parseSavedNodeHostAurotroneIdTarget(value: unknown): SavedNodeHostAurotroneIdTarget {
  if (isRecord(value) && value.v !== undefined) {
    return parseNodeV2Target(value);
  }
  if (
    !isRecord(value) ||
    typeof value.hostname !== "string" ||
    !value.hostname ||
    !isRecord(value.pin) ||
    !isAuroId(value.pin.auro_id) ||
    !isKeyFingerprint(value.pin.root_fp) ||
    typeof value.pin.binding_seq !== "number" ||
    !Number.isSafeInteger(value.pin.binding_seq) ||
    value.pin.binding_seq < 1 ||
    !isRecord(value.evidence) ||
    !isEd25519PublicKey(value.evidence.root_pub) ||
    typeof value.relayUrl !== "string"
  ) {
    throw new Error("invalid Aurotrone ID node target");
  }
  const relayUrl = parseNodeRelayUrl(value.relayUrl);
  if (!relayUrl) {
    throw new Error("invalid Aurotrone ID relay URL");
  }
  const discoveryUrl =
    value.discoveryUrl === undefined ? undefined : parseNodeDiscoveryOrigin(value.discoveryUrl);
  let freshness: FreshnessState | undefined;
  if (value.freshness !== undefined) {
    const stored = value.freshness;
    if (!isRecord(stored) || stored.auro_id !== value.pin.auro_id) {
      throw new Error("invalid Aurotrone ID node freshness state");
    }
    const marker = stored.snapshot;
    if (marker === null) {
      freshness = { auro_id: stored.auro_id, snapshot: null };
    } else {
      if (
        !isRecord(marker) ||
        !isNonNegativeInteger(marker.seq) ||
        !isNonNegativeInteger(marker.issued_at) ||
        !isNonNegativeInteger(marker.binding_seq) ||
        (marker.k_gw !== undefined && !isEd25519PublicKey(marker.k_gw))
      ) {
        throw new Error("invalid Aurotrone ID node freshness state");
      }
      freshness = {
        auro_id: stored.auro_id,
        snapshot: {
          seq: marker.seq,
          issued_at: marker.issued_at,
          binding_seq: marker.binding_seq,
          ...(marker.k_gw !== undefined ? { k_gw: marker.k_gw } : {}),
        },
      };
    }
  }
  if (value.pin.k_gw !== undefined && !isEd25519PublicKey(value.pin.k_gw)) {
    throw new Error("invalid Aurotrone ID node pin");
  }
  const binding = parseStatement(value.evidence.binding, "ServerBinding");
  if (
    !binding.ok ||
    binding.statement.body.binding_seq !== value.pin.binding_seq ||
    binding.statement.body.auro_id !== value.pin.auro_id ||
    binding.statement.body.hostname !== value.hostname ||
    (value.pin.k_gw !== undefined && binding.statement.body.k_gw !== value.pin.k_gw)
  ) {
    throw new Error("invalid Aurotrone ID ServerBinding");
  }
  return {
    hostname: value.hostname,
    pin: {
      auro_id: value.pin.auro_id,
      root_fp: value.pin.root_fp,
      binding_seq: value.pin.binding_seq,
      ...(value.pin.k_gw !== undefined ? { k_gw: value.pin.k_gw } : {}),
    },
    evidence: { root_pub: value.evidence.root_pub, binding: binding.statement },
    relayUrl,
    ...(discoveryUrl ? { discoveryUrl } : {}),
    ...(freshness ? { freshness: clampFreshnessState(freshness, value.pin.binding_seq) } : {}),
  };
}

export function parseNodeRelayUrl(value: unknown): string | undefined {
  const relay = typeof value === "string" ? URL.parse(value) : null;
  if (
    !relay ||
    !["https:", "http:"].includes(relay.protocol) ||
    relay.username ||
    relay.password ||
    relay.hash
  ) {
    return undefined;
  }
  return relay.href;
}

export function parseNodeDiscoveryOrigin(value: unknown): string {
  if (typeof value !== "string" || !isNodeDiscoveryOrigin(value)) {
    throw new Error("invalid Aurotrone ID Discovery origin");
  }
  return new URL(value).origin;
}

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

export function sameNodeHostAurotroneIdIdentity(
  a: SavedNodeHostAurotroneIdTarget,
  b: SavedNodeHostAurotroneIdTarget,
): boolean {
  if (a.v === 2 || b.v === 2) {
    return (
      a.v === 2 &&
      b.v === 2 &&
      a.hostname === b.hostname &&
      a.auroId === b.auroId &&
      sameGeneration(a, b) &&
      a.bindingDigest === b.bindingDigest &&
      a.inviteId === b.inviteId &&
      a.requestId === b.requestId &&
      a.grantId === b.grantId &&
      a.scopeDigest === b.scopeDigest &&
      a.peerKey === b.peerKey &&
      a.nodeKeyId === b.nodeKeyId
    );
  }
  return (
    a.hostname === b.hostname && a.pin.auro_id === b.pin.auro_id && a.pin.root_fp === b.pin.root_fp
  );
}

export function sameNodeHostAurotroneIdScope(
  a: SavedNodeHostAurotroneIdTarget,
  b: SavedNodeHostAurotroneIdTarget,
): boolean {
  return sameNodeHostAurotroneIdIdentity(a, b) && a.discoveryUrl === b.discoveryUrl;
}
