import { truncateUtf16Safe } from "@aurotrone/normalization-core/utf16-slice";
import {
  sameGeneration,
  type AuthorityState,
  type SignedStatement,
} from "../../../packages/aurotrone-id-protocol/src/index.js";
import { prepareCorePluginStateReplacement } from "../../plugin-state/plugin-state-store.js";
import type { ClientTrust } from "./client-trust.js";
import type { DeviceTokenBinding } from "./device-token-binding.js";
import type { PreparedMemberRole } from "./member-profile-role-contract.js";
import type { MemberRecoveryUse } from "./member-recovery-use-contract.js";
import { generationLineageSchema } from "./tunnel-principal-schema.js";

export type AurotroneIdAccount = {
  sub: string;
  email: string | null;
  name: string | null;
  exp: number;
  emailVerified?: boolean;
};

export type StoredAuro = {
  v: 1;
  auro_id: string;
  hostname: string | null;
  authority: AuthorityState | null;
  client_trust?: ClientTrust;
  owner_profile?: { sub: string; email?: string; name?: string };
  binding: SignedStatement<"ServerBinding"> | null;
  invite_reports?: Record<string, InviteReport>;
  token_bindings?: DeviceTokenBinding[];
  member_approved_at?: Record<string, number | null>;
  member_profile_roles?: Record<string, boolean>;
  member_browser_requests?: Record<string, MemberBrowserRequestState>;
  member_recovery_uses?: MemberRecoveryUse[];
  pending_unlinks?: Array<{
    statement: SignedStatement<"AuroUnlink">;
    hostname: string;
    discovery_url: string;
    refused?: string;
  }>;
  discovery: {
    owner_account_id: string | null;
    published_binding_seq: number;
    published_snapshot_seq: number;
    registration_unsent?: boolean;
    publish_pending?: boolean;
    published_snapshot_at?: number;
    mailbox_cursor: string | null;
  };
};

export type MemberBrowserRequestState = {
  notice: {
    requestId: string;
    label: string;
    location: string | null;
    requestedAt: number;
    expiresAt: number;
  } | null;
  recent: Array<{ requestId: string; until: number }>;
  terminal?: Array<{ requestId: string; until: number }>;
  blockedUntil?: number | null;
};

export type InviteReport = {
  account_id?: string;
  email: string | null;
  display_name: string | null;
  location_hint: string | null;
  resolution?: "approved" | "denied" | "expired";
  resolved_at?: number;
  existingProfile?: {
    id: string;
    displayName: string | null;
    fallbackReason?: string;
    placeholder?: true;
  };
};

export function assertSameAuroIdentity(
  current: StoredAuro | undefined,
  expected: StoredAuro,
): void {
  if (
    current?.binding !== expected.binding ||
    current?.authority?.anchor.root_pub !== expected.authority?.anchor.root_pub
  ) {
    throw new Error("auro identity changed during registration recovery");
  }
}

export function emptyRecord(auroId: string): StoredAuro {
  return {
    v: 1,
    auro_id: auroId,
    hostname: null,
    authority: null,
    binding: null,
    discovery: {
      owner_account_id: null,
      published_binding_seq: 0,
      published_snapshot_seq: 0,
      mailbox_cursor: null,
    },
  };
}

export function assertStoredAuroText(value: unknown, field: string): void {
  if (value !== null && (typeof value !== "string" || value.length > 256)) {
    throw new Error(`Aurotrone ID ${field} must be null or at most 256 characters`);
  }
}

export function storedOwnerProfile(
  account: AurotroneIdAccount,
): NonNullable<StoredAuro["owner_profile"]> {
  assertStoredAuroText(account.sub, "owner account ID");
  return {
    sub: account.sub,
    ...(typeof account.email === "string" ? { email: truncateUtf16Safe(account.email, 256) } : {}),
    ...(typeof account.name === "string" ? { name: truncateUtf16Safe(account.name, 256) } : {}),
  };
}

type StoredAuroCore = Omit<
  StoredAuro,
  | "v"
  | "authority"
  | "client_trust"
  | "invite_reports"
  | "token_bindings"
  | "member_approved_at"
  | "member_browser_requests"
  | "member_recovery_uses"
> & {
  v: 2;
  clientTrust?: Omit<ClientTrust, "subjects"> & { subjectCount: number };
  authority: Omit<AuthorityState, "owner_devices" | "members" | "invites"> | null;
};

type AuroRows = {
  current: StoredAuroCore;
  [key: `client-subject:${number}`]: ClientTrust["subjects"][number];
  "owner-devices": AuthorityState["owner_devices"];
  members: AuthorityState["members"];
  [key: `members:${number}`]: AuthorityState["members"];
  invites: AuthorityState["invites"];
  "invite-reports": NonNullable<StoredAuro["invite_reports"]>;
  "member-approvals": NonNullable<StoredAuro["member_approved_at"]>;
  [key: `member-browser-requests:${number}`]: NonNullable<StoredAuro["member_browser_requests"]>;
  "token-bindings": StoredTokenBindings;
  [key: `member-recovery-use:${number}`]: MemberRecoveryUse;
};
type AuroRow = AuroRows[keyof AuroRows] | StoredAuro;

type StoredTokenBindings = { v: 1; bindings: DeviceTokenBinding[] };

function openStore() {
  return prepareCorePluginStateReplacement<AuroRow>({
    ownerId: "core:aurotrone-id",
    namespace: "auro",
    retention: "retained",
  });
}

export function auroStoreRows(record: StoredAuro): AuroRows {
  const {
    authority,
    client_trust,
    invite_reports,
    member_approved_at,
    member_browser_requests,
    token_bindings,
    member_recovery_uses,
    ...core
  } = record;
  const coreWithTrust: Pick<StoredAuroCore, "clientTrust"> = {};
  const trustRows: Pick<AuroRows, `client-subject:${number}`> = {};
  if (client_trust) {
    const { subjects, ...header } = client_trust;
    coreWithTrust.clientTrust = { ...header, subjectCount: subjects.length };
    subjects.forEach((subject, index) => {
      trustRows[`client-subject:${index}`] = subject;
    });
  }
  let anchor: StoredAuroCore["authority"] = null;
  if (authority) {
    const { owner_devices: _owners, members: _members, invites: _invites, ...rest } = authority;
    anchor = rest;
  }
  const memberEntries = Object.entries(authority?.members ?? {});
  const memberRows: Record<string, AuthorityState["members"]> = {};
  for (let offset = 32; offset < memberEntries.length; offset += 32) {
    memberRows[`members:${offset / 32}`] = Object.fromEntries(
      memberEntries.slice(offset, offset + 32),
    );
  }
  const browserRows: Record<string, NonNullable<StoredAuro["member_browser_requests"]>> = {};
  if (member_browser_requests) {
    const entries = Object.entries(member_browser_requests);
    for (let offset = 0; offset < Math.max(entries.length, 1); offset += 32) {
      browserRows[`member-browser-requests:${offset / 32}`] = Object.fromEntries(
        entries.slice(offset, offset + 32),
      );
    }
  }
  return {
    current: { ...core, ...coreWithTrust, v: 2, authority: anchor },
    ...trustRows,
    "owner-devices": authority?.owner_devices ?? {},
    members: Object.fromEntries(memberEntries.slice(0, 32)),
    ...memberRows,
    ...browserRows,
    ...Object.fromEntries(
      (member_recovery_uses ?? []).map((use) => [`member-recovery-use:${use.seq}`, use]),
    ),
    invites: authority?.invites ?? {},
    "invite-reports": invite_reports ?? {},
    "member-approvals": member_approved_at ?? {},
    "token-bindings": { v: 1, bindings: token_bindings ?? [] },
  };
}

export async function readStoredAuro(): Promise<StoredAuro | undefined> {
  const entries = new Map((await openStore().entries()).map(({ key, value }) => [key, value]));
  // SAFETY: only this module writes current; its v field distinguishes the two persisted layouts.
  const record = entries.get("current") as StoredAuroCore | StoredAuro | undefined;
  if (!record) {
    return undefined;
  }
  if (record.v === 1) {
    // SAFETY: only this module writes token-bindings, always as StoredTokenBindings.
    const bindings = entries.get("token-bindings") as StoredTokenBindings | undefined;
    return bindings ? { ...record, token_bindings: bindings.bindings } : record;
  }
  const section = <Key extends keyof AuroRows>(key: Key): AuroRows[Key] => {
    if (!entries.has(key)) {
      throw new Error(`Aurotrone ID auro storage is incomplete: missing ${key}`);
    }
    // SAFETY: these fixed keys are written together by auroStoreRows under this module's owner.
    return entries.get(key) as AuroRows[Key];
  };
  const recoveryUses = [...entries]
    .filter(([key]) => key.startsWith("member-recovery-use:"))
    // SAFETY: only auroStoreRows writes these evidence rows, atomically with admission.
    .map(([, value]) => value as MemberRecoveryUse)
    .toSorted((a, b) => a.seq - b.seq);
  const { clientTrust, ...core } = record;
  let client_trust: ClientTrust | undefined;
  if (clientTrust) {
    const { subjectCount, ...header } = clientTrust;
    if (header.pendingReset) {
      const { lineage, predecessor } = header.pendingReset;
      if (
        !generationLineageSchema.safeParse(lineage).success ||
        lineage.auroId !== record.auro_id ||
        lineage.auroId !== predecessor.auroId ||
        !sameGeneration(lineage, predecessor) ||
        sameGeneration(lineage, header.binding)
      ) {
        throw new Error("Invalid retiring Aurotrone ID generation; reconcile the pending reset");
      }
    }
    if (
      record.authority ||
      record.binding ||
      header.binding.auroId !== record.auro_id ||
      !Number.isSafeInteger(subjectCount) ||
      subjectCount < 1 ||
      subjectCount > entries.size
    ) {
      throw new Error("Invalid Aurotrone ID client trust storage");
    }
    client_trust = {
      ...header,
      subjects: Array.from({ length: subjectCount }, (_, index) =>
        section(`client-subject:${index}`),
      ),
    };
  }
  return {
    ...core,
    ...(client_trust ? { client_trust } : {}),
    v: 1,
    authority: record.authority
      ? {
          ...record.authority,
          owner_devices: section("owner-devices"),
          members: Object.assign(
            {},
            section("members"),
            ...[...entries]
              .filter(([key]) => key.startsWith("members:"))
              // SAFETY: the auro writer stores member records in every members chunk.
              .map(([, value]) => value as AuthorityState["members"]),
          ),
          invites: section("invites"),
        }
      : null,
    invite_reports: section("invite-reports"),
    member_approved_at: section("member-approvals"),
    ...(entries.has("member-browser-requests:0")
      ? {
          member_browser_requests: Object.assign(
            {},
            ...[...entries]
              .filter(([key]) => key.startsWith("member-browser-requests:"))
              // SAFETY: auroStoreRows writes member request records into every browser-request chunk.
              .map(([, value]) => value as NonNullable<StoredAuro["member_browser_requests"]>),
          ),
        }
      : {}),
    ...(recoveryUses.length ? { member_recovery_uses: recoveryUses } : {}),
    token_bindings: section("token-bindings").bindings,
  };
}

export async function clearStoredAuro(assertCurrent: () => void) {
  await openStore().replace(new Map(), assertCurrent);
}

export async function writeStoredAuro(
  record: StoredAuro,
  assertCurrent?: () => void,
  roles: readonly PreparedMemberRole[] = [],
  onCommitted?: () => void,
): Promise<void> {
  const store = openStore();
  const entries = new Map(Object.entries(auroStoreRows(record)));
  if (!roles.length) {
    await store.replace(entries, assertCurrent);
    onCommitted?.();
    return;
  }
  const { setCanonicalUserProfileRolesWithCoreState } =
    await import("../../state/user-profile-writes.js");
  const publications = new Map(roles.map((role) => [role.assignment.profileId, role]));
  await setCanonicalUserProfileRolesWithCoreState(
    store.prepare(entries),
    roles.map((role) => role.assignment),
    {
      onCommitted,
      assertCurrent: () => {
        assertCurrent?.();
        for (const role of roles) {
          role.assertCurrent();
        }
      },
      onRoleCommitted: (change) => {
        publications.get(change.profileId)?.onRoleCommitted(change);
      },
    },
  );
}
