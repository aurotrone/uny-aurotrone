import type {
  MemberRole,
  NodeDescription,
} from "../../../packages/aurotrone-id-protocol/src/statements/types.js";
import type { GatewayOperatorRoleDefinition } from "../../config/types.gateway.js";
import { freezeJsonSnapshot } from "../../shared/immutable-data.js";
import { notifyListeners, registerListener } from "../../shared/listeners.js";
import { OperatorRefusalError } from "../operator-refusal.js";
import { sameScheduleLineage, type GenerationLineage } from "./schedule-lineage.js";

type Listing = { auroId: string; rootPub: string; listedSeq: number; ownerDevice?: string };
type ClientAuthority = Listing | (GenerationLineage & { grantId: string });

export type AurotroneIdTunnelPrincipal =
  | { kind: "owner"; peerKey: string; authority?: ClientAuthority }
  | { kind: "node"; peerKey: string; authority?: ClientAuthority }
  | {
      kind: "member";
      peerKey: string;
      accountId: string;
      role: MemberRole;
      authority?: ClientAuthority;
    };

export function sameAuthority(a: ClientAuthority, b: ClientAuthority) {
  if (!sameScheduleLineage(a, b)) {
    return false;
  }
  if ("v" in a || "v" in b) {
    return "v" in a && "v" in b && a.grantId === b.grantId;
  }
  return a.listedSeq === b.listedSeq && a.ownerDevice === b.ownerDevice;
}

export type AurotroneIdTunnelPrincipalResolver = (
  peerKey: string,
) => Promise<AurotroneIdTunnelPrincipal | undefined>;

export type AurotroneIdTunnelPrincipalLookup = (
  peerKey: string,
) => AurotroneIdTunnelPrincipal | undefined;

let resolver: AurotroneIdTunnelPrincipalResolver | undefined;
export type ScheduledOwnerLookup = (
  peerKey: string,
  recorded: AurotroneIdTunnelPrincipal,
) => (GenerationLineage & { grantId: string }) | undefined | null;
let scheduledOwner: ScheduledOwnerLookup | undefined;
let lookup: AurotroneIdTunnelPrincipalLookup | undefined;
let prepareLookup: (() => Promise<void>) | undefined;
let recordActivity: ((peerKey: string) => void) | undefined;
let memberAccountLookup: ((accountId: string) => boolean) | undefined;

export function setAurotroneIdMemberAccountLookup(
  next: ((accountId: string) => boolean) | undefined,
): void {
  memberAccountLookup = next;
}

export function isAurotroneIdProfileMember(accountIds: readonly string[] | undefined): boolean {
  return accountIds?.some((accountId) => memberAccountLookup?.(accountId) === true) ?? false;
}
const changes = new Set<() => void>();

export function notifyAurotroneIdTunnelPrincipalsChanged(): void {
  notifyListeners(changes, undefined);
}

export function onAurotroneIdTunnelPrincipalsChanged(listener: () => void): () => void {
  return registerListener(changes, listener);
}

export function setAurotroneIdTunnelPrincipalResolver(
  next: AurotroneIdTunnelPrincipalResolver | undefined,
): void {
  resolver = next;
}

export function isAurotroneIdTunnelPrincipalAdmitted(
  principal: AurotroneIdTunnelPrincipal | undefined,
): principal is AurotroneIdTunnelPrincipal {
  return principal !== undefined;
}

export async function resolveAurotroneIdTunnelPrincipal(
  peerKey: string,
): Promise<AurotroneIdTunnelPrincipal | undefined | null> {
  if (!resolver) {
    return null;
  }
  const principal = await resolver(peerKey);
  return isAurotroneIdTunnelPrincipalAdmitted(principal) ? principal : undefined;
}

export function setAurotroneIdTunnelPrincipalLookup(
  next: AurotroneIdTunnelPrincipalLookup | undefined,
  prepare?: () => Promise<void>,
  currentScheduledOwner?: ScheduledOwnerLookup,
): void {
  scheduledOwner = currentScheduledOwner;
  lookup = next;
  prepareLookup = prepare;
  notifyAurotroneIdTunnelPrincipalsChanged();
}

export async function prepareAurotroneIdTunnelPrincipalLookup(): Promise<AurotroneIdTunnelPrincipalLookup> {
  await prepareLookup?.();
  return (peerKey) => {
    const principal = lookup?.(peerKey);
    return isAurotroneIdTunnelPrincipalAdmitted(principal) ? principal : undefined;
  };
}

export function readAurotroneIdTunnelPrincipal(
  peerKey: string,
): AurotroneIdTunnelPrincipal | undefined | null {
  return lookup ? lookup(peerKey) : null;
}

const channelGuards = new WeakMap<AurotroneIdTunnelPrincipal, () => boolean>();

export function guardBrowserChannel(principal: AurotroneIdTunnelPrincipal, current: () => boolean) {
  channelGuards.set(principal, current);
}

export function browserChannelGuard(principal: AurotroneIdTunnelPrincipal) {
  return channelGuards.get(principal);
}

export function snapshotTunnelPrincipal(principal: AurotroneIdTunnelPrincipal) {
  return browserChannelGuard(principal)
    ? principal
    : freezeJsonSnapshot(structuredClone(principal));
}

export function isAurotroneIdTunnelPrincipalCurrent(principal: AurotroneIdTunnelPrincipal): boolean {
  if (!isAurotroneIdTunnelPrincipalAdmitted(principal)) {
    return false;
  }
  const channel = browserChannelGuard(principal);
  if (channel) {
    return channel();
  }
  const current = lookup?.(principal.peerKey);
  if (!current || current.kind !== principal.kind) {
    return false;
  }
  const original = principal.authority;
  const live = current.authority;
  if (live && "v" in live && (!original || current.peerKey !== principal.peerKey)) {
    return false;
  }
  if (original && (!live || !sameAuthority(original, live))) {
    return false;
  }
  return (
    current.kind === "owner" ||
    current.kind === "node" ||
    (principal.kind === "member" && current.accountId === principal.accountId)
  );
}

export function isAurotroneIdScheduledPrincipalCurrent(
  principal: AurotroneIdTunnelPrincipal,
): boolean | null {
  if (
    scheduledOwner &&
    principal.kind !== "node" &&
    principal.authority &&
    "v" in principal.authority &&
    !browserChannelGuard(principal)
  ) {
    const current = scheduledOwner(principal.peerKey, principal);
    return current === null
      ? null
      : current !== undefined && sameAuthority(principal.authority, current);
  }
  return isAurotroneIdTunnelPrincipalCurrent(principal);
}

export function isSameAurotroneIdTunnelPrincipal(
  left: AurotroneIdTunnelPrincipal | undefined,
  right: AurotroneIdTunnelPrincipal | undefined,
): boolean {
  if (!left || !right) {
    return left === right;
  }
  const a = left.authority;
  const b = right.authority;
  if (!a || !b || left.peerKey !== right.peerKey || left.kind !== right.kind) {
    return false;
  }
  if (!sameAuthority(a, b)) {
    return false;
  }
  if (left.kind === "member" && right.kind === "member") {
    return left.accountId === right.accountId;
  }
  return true;
}

export function aurotroneIdTunnelUser(principal: AurotroneIdTunnelPrincipal): string | undefined {
  return principal.kind === "member" ? `aurotrone-id:${principal.accountId}` : undefined;
}

export function aurotroneIdTunnelRolePolicy(
  principal: AurotroneIdTunnelPrincipal | Pick<AurotroneIdTunnelPrincipal, "kind"> | undefined,
): GatewayOperatorRoleDefinition | undefined {
  return principal?.kind === "node"
    ? { scopes: [], agents: [], sessions: { others: "none" } }
    : undefined;
}

export function aurotroneIdSubjectRolePolicy(
  principal: AurotroneIdTunnelPrincipal | Pick<AurotroneIdTunnelPrincipal, "kind"> | undefined,
  resolveProfileRole: () => GatewayOperatorRoleDefinition | undefined,
): GatewayOperatorRoleDefinition | undefined {
  if (principal?.kind === "owner") {
    return undefined;
  }
  return (
    aurotroneIdTunnelRolePolicy(principal) ??
    resolveProfileRole() ??
    (principal?.kind === "member"
      ? { scopes: [], agents: [], sessions: { others: "none" } }
      : undefined)
  );
}

export function currentOwnerDevicePrincipal(
  client:
    | {
        connId?: string;
        internal?: {
          aurotroneIdPrincipal?: AurotroneIdTunnelPrincipal;
          syntheticClient?: boolean;
          remoteIngressPrincipal?: unknown;
        };
      }
    | null
    | undefined,
): AurotroneIdTunnelPrincipal | undefined {
  const principal = client?.internal?.aurotroneIdPrincipal;
  return principal?.kind === "owner" &&
    client?.connId &&
    !client.internal?.syntheticClient &&
    !client.internal?.remoteIngressPrincipal &&
    isAurotroneIdTunnelPrincipalCurrent(principal)
    ? principal
    : undefined;
}

export class AurotroneIdPrincipalChangedError extends OperatorRefusalError {
  constructor() {
    super("sign-in-ended");
  }
}

export async function prepareAurotroneIdTunnelPrincipal(
  principal: AurotroneIdTunnelPrincipal,
): Promise<void> {
  if (!browserChannelGuard(principal)) {
    await prepareLookup?.();
  }
  if (!isAurotroneIdTunnelPrincipalCurrent(principal)) {
    throw new AurotroneIdPrincipalChangedError();
  }
}

export function recordAurotroneIdTunnelActivity(principal: AurotroneIdTunnelPrincipal): void {
  if (isAurotroneIdTunnelPrincipalCurrent(principal)) {
    recordActivity?.(principal.peerKey);
  }
}

export function setAurotroneIdTunnelActivityRecorder(next: typeof recordActivity): void {
  recordActivity = next;
}

let nodeDescription: ((peerKey: string) => NodeDescription | undefined) | undefined;

export function setAurotroneIdNodeDescriptionLookup(next: typeof nodeDescription): void {
  nodeDescription = next;
}

export function openAuroIdNodeDescription(peerKey: string): NodeDescription | undefined {
  return nodeDescription?.(peerKey);
}
