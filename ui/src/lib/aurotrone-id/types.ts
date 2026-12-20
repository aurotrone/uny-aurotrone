import type {
  MemberDeviceApprover,
  MemberRole,
  SignedStatement,
} from "../../../../packages/aurotrone-id-protocol/src/index.ts";
import type { AurotroneIdLinkPreparation } from "./link.ts";

export type AurotroneIdPublication =
  | { state: "published"; ownerAccountId: string | null; snapshotSeq: number }
  | { state: "needs_enrollment_code" }
  | { state: "failed"; code: string; message: string; retryable?: boolean; retryAt?: number };

export type AurotroneIdStatusResult = {
  status: {
    state: "off" | "unconfigured" | "on" | "keys_refused" | "failed" | "standby";
    tunnel?: { state: string; relayOnline?: boolean };
    key?: "endpoint" | "gateway";
    hostname?: string;
    reason?:
      | "keys_missing"
      | "key_mismatch"
      | "held_elsewhere"
      | "stale"
      | "unreachable"
      | "checking";
  };
  link: {
    version?: 2;
    accountUnlinkUrl?: string;
    linked: boolean;
    auroId?: string;
    hostname?: string;
    rootPub?: string;
  };
  channel: "local_operator" | "tunnel" | null;
  remoteAccessSetup: "local" | "personal_admin" | null;
  publication?: AurotroneIdPublication;
  accountSignIn: "popup" | "device" | null;
  owner?: boolean;
  ownerDeviceCount?: number;
  connection?: AurotroneIdConnection;
  services: {
    issuerUrl: string | null;
    discoveryUrl: string | null;
    loaderDomain: string | null;
    clientId?: string | null;
  };
};

type AurotroneIdConnection =
  | { kind: "local"; accountEmail?: string | null; accountName?: string | null }
  | { kind: "none" }
  | {
      kind: "owner";
      deviceLabel: string | null;
      ownerAccountId: string | null;
      accountEmail?: string | null;
      accountName?: string | null;
    }
  | {
      kind: "member";
      role: MemberRole;
      accountId: string;
      email: string | null;
      displayName: string | null;
      invitedBy?: { name: string | null; email: string | null } | null;
    };

export type AurotroneIdPeopleLink = AurotroneIdStatusResult["link"] & {
  seq?: number;
  members?: Array<{
    accountId: string;
    displayName: string | null;
    email: string | null;
    devices?: Array<{ peerKey: string; approvedBy: MemberDeviceApprover | null }>;
  }>;
  recoveryUses?: AurotroneIdRecoveryUse[];
  ownerDevices?: AurotroneIdOwnerDevice[];
  publication?: AurotroneIdPublication;
  invites?: AurotroneIdPendingInvite<{
    reported: { email: string | null; displayName: string | null };
  }>[];
  nodeInvites?: AurotroneIdPendingInvite[];
  browserRequests?: {
    requestId: string;
    accountId: string;
    displayName: string | null;
    email: string | null;
    label: string;
    location: string | null;
    requestedAt: number;
    expiresAt: number;
  }[];
};

export type AurotroneIdRecoveryUse = {
  seq: number;
  accountId: string;
  memberName: string;
  deviceLabel: string;
  peerKey: string;
  peerFp: string;
  usedAt: number;
};

type AurotroneIdPendingInvite<Pending = unknown> = {
  inviteId: string;
  label: string;
  status: "open" | "pending" | "approved" | "denied" | "expired";
  pending?: Pending & { requestedAt: number; decideBy: number };
};

export type AurotroneIdOwnerDevice = {
  devicePub: string;
  deviceFp: string;
  label: string;
  peerKeys: string[];
  approvedBy: string;
  nodePeerKey?: string;
  lastSeen: number;
  cert: SignedStatement<"OwnerDeviceCert">;
};

export type AurotroneIdSignedIn = {
  sub: string;
  email: string | null;
  name: string | null;
  exp: number;
  idToken: string;
};

export type { AurotroneIdLinkPreparation };
