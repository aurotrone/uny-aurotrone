import type { GatewayBrowserClient } from "../api/gateway.ts";
import type { ModelAuthStatusResult } from "../api/types.ts";
import { t } from "../i18n/index.ts";
import { registerAurotroneIdEnglish } from "../i18n/locales/en-aurotrone-id.ts";
import { formatDurationHuman } from "../lib/format-duration.ts";
import { formatDateTimeMs } from "../lib/format.ts";
import { readMembership, usesMembership } from "../lib/aurotrone-id/membership.ts";
import type {
  AurotroneIdPeopleLink,
  AurotroneIdPublication,
  AurotroneIdStatusResult,
} from "../lib/aurotrone-id/types.ts";
import { planDeadlineItems, nextChangeAt } from "./sidebar-attention-auth-deadline.ts";
import type { SidebarAttentionItem } from "./sidebar-attention-entries.ts";

registerAurotroneIdEnglish();

function buildAurotroneIdKeyAttention(
  status: AurotroneIdStatusResult,
  publication?: AurotroneIdPublication | null,
): SidebarAttentionItem | null {
  if (status.channel !== "local_operator" || !status.link.linked || status.status.state === "off") {
    return null;
  }
  const refused = status.status.state === "keys_refused";
  if (!refused && !(publication?.state === "failed" && publication.code === "binding_superseded")) {
    return null;
  }
  return {
    type: "attention",
    category: "system",
    kind: "openAuroIdKeys",
    severity: "error",
    icon: "key",
    requiresAction: true,
    dismissal: null,
    signature: JSON.stringify([
      status.link.auroId,
      refused ? status.status.reason : "binding_superseded",
    ]),
    label: t(
      refused
        ? status.status.reason === "key_mismatch"
          ? "aurotroneId.keysMismatch"
          : "aurotroneId.keysMissing"
        : "aurotroneId.bindingSuperseded",
    ),
    detail: t(refused ? "aurotroneId.keysRefusedDetail" : "aurotroneId.bindingSupersededDetail"),
    action: { kind: "openAuroIdRecovery", label: t("aurotroneId.moveToNewKeys") },
  };
}

function buildAurotroneIdStandbyAttention(
  status: AurotroneIdStatusResult,
): SidebarAttentionItem | null {
  const reason = status.status.reason;
  if (
    status.channel !== "local_operator" ||
    status.status.state !== "standby" ||
    (reason !== "held_elsewhere" && reason !== "stale" && reason !== "unreachable")
  ) {
    return null;
  }
  const label =
    reason === "stale"
      ? "standbyStale"
      : reason === "unreachable"
        ? "standbyUnreachable"
        : "standbyHeldElsewhere";
  return {
    type: "attention",
    category: "system",
    kind: "openAuroIdStandby",
    severity: reason === "unreachable" ? "warning" : "error",
    icon: "alertTriangle",
    requiresAction: true,
    dismissal: null,
    signature: JSON.stringify([status.link.auroId, reason]),
    label: t(`aurotroneId.${label}`),
    detail: t(`aurotroneId.${label}Detail`, {
      hostname: status.status.hostname ?? status.link.hostname ?? t("aurotroneId.thisAuro"),
    }),
    action: { kind: "openAuroIdStandby" },
  };
}

function listJoinRequests(link: AurotroneIdPeopleLink) {
  return [
    ...(link.invites ?? []).map((invite) => ({
      kind: "member" as const,
      invite,
      name: invite.pending?.reported.displayName || invite.pending?.reported.email || invite.label,
    })),
    ...(link.nodeInvites ?? []).map((invite) => ({
      kind: "node" as const,
      invite,
      name: invite.label,
    })),
  ].flatMap(({ kind, invite, name }) => {
    const pending = invite.status === "pending" ? invite.pending : undefined;
    return pending
      ? [
          {
            kind,
            inviteId: invite.inviteId,
            name,
            requestedAt: pending.requestedAt,
            decideByMs: pending.decideBy * 1000,
          },
        ]
      : [];
  });
}

function joinRequestAttention(
  request: ReturnType<typeof listJoinRequests>[number],
  nowMs: number,
): SidebarAttentionItem {
  return {
    type: "attention",
    category: "system",
    kind: "openAuroIdRequest",
    severity: "warning",
    icon: "users",
    requiresAction: true,
    dismissal: null,
    signature: JSON.stringify([request.kind, request.inviteId, request.requestedAt]),
    label: t(
      request.kind === "node" ? "aurotroneId.nodeAskedToJoin" : "aurotroneId.memberAskedToJoin",
      { name: request.name },
    ),
    detail: t("aurotroneId.joinRequestDetail"),
    meta: {
      status: t("aurotroneId.joinRequestTimeLeft", {
        time: formatDurationHuman(request.decideByMs - nowMs),
      }),
    },
    arrivedAtMs: request.requestedAt ? request.requestedAt * 1000 : undefined,
    action: {
      kind: "navigate",
      routeId: "access",
      search: `?${new URLSearchParams({ request: `${request.kind}:${request.inviteId}` })}`,
    },
  };
}

function recoveryUseAttention(
  auroId: string | undefined,
  use: NonNullable<AurotroneIdPeopleLink["recoveryUses"]>[number],
): SidebarAttentionItem {
  const signature = JSON.stringify([auroId, use.seq]);
  return {
    type: "attention",
    category: "system",
    kind: "openAuroIdRecoveryUse",
    severity: "warning",
    icon: "key",
    requiresAction: true,
    dismissal: { kind: "openAuroIdRecoveryUse", signature },
    signature,
    label: t("aurotroneId.memberUsedRecoveryKit", { name: use.memberName }),
    detail: t("aurotroneId.memberRecoveryUseDetail", { browser: use.deviceLabel }),
    meta: {
      context: use.deviceLabel,
      status: formatDateTimeMs(use.usedAt * 1000, {
        year: "numeric",
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
        second: "2-digit",
        timeZoneName: "short",
      }),
    },
    arrivedAtMs: use.usedAt * 1000,
    action: {
      kind: "navigate",
      routeId: "access",
      search: `?${new URLSearchParams({ member: use.accountId, device: use.peerKey })}`,
    },
  };
}

function timeLeftRefreshMs(remainingMs: number): number {
  return remainingMs > 86_400_000 ? 3_600_000 : remainingMs > 3_600_000 ? 60_000 : 5_000;
}

type AurotroneIdAttention = {
  items(nowMs: number): SidebarAttentionItem[];
  nextChangeAt(nowMs: number): number | undefined;
};

async function readAurotroneIdAttention(
  client: GatewayBrowserClient,
  current: () => boolean,
): Promise<AurotroneIdAttention | null> {
  const status = await client.request<AurotroneIdStatusResult>("aurotroneId.status", {});
  if (!current()) {
    return null;
  }
  const v2 = usesMembership(status.link) && status.status.state === "on";
  const manage =
    status.owner || status.connection?.kind === "owner" || status.channel === "local_operator";
  const [inventory, enrollment] = v2
    ? await Promise.all([
        manage ? readMembership(client.request.bind(client), status.link).catch(() => null) : null,
        manage || status.connection?.kind === "member"
          ? client
              .request<{
                pending: {
                  role: "member" | "owner";
                  accountId?: string;
                  expiresAtMs: number;
                } | null;
              }>("aurotroneId.enrollment.pending", {})
              .then(
                ({ pending }) => pending,
                () => null,
              )
          : null,
      ])
    : [null, null];
  const link =
    !usesMembership(status.link) &&
    status.status.state !== "keys_refused" &&
    status.status.state !== "off" &&
    status.owner &&
    status.link.linked
      ? (await client.request<{ link: AurotroneIdPeopleLink }>("aurotroneId.people", {})).link
      : null;
  const key =
    buildAurotroneIdStandbyAttention(status) ??
    buildAurotroneIdKeyAttention(status, link?.publication);
  const requests =
    inventory?.role === "owner"
      ? inventory.invites.flatMap((invite) =>
          invite.pending
            ? [
                {
                  kind: invite.kind,
                  inviteId: invite.inviteId,
                  name: invite.label,
                  requestedAt: (invite.pending.requestedAtMs ?? 0) / 1000,
                  decideByMs: invite.expiresAtMs,
                },
              ]
            : [],
        )
      : link
        ? listJoinRequests(link)
        : [];
  const member = status.connection?.kind === "member" ? status.connection : undefined;
  const pendingEnrollment = (nowMs: number) =>
    enrollment &&
    enrollment.expiresAtMs > nowMs &&
    (member ? enrollment.role === "member" && enrollment.accountId === member.accountId : manage)
      ? enrollment
      : null;
  const browsers = link?.browserRequests ?? [];
  const pendingBrowsers = (nowMs: number) =>
    browsers.filter((request) => request.expiresAt * 1000 > nowMs);
  const pendingAt = (nowMs: number) => requests.filter((request) => request.decideByMs > nowMs);
  return {
    items: (nowMs) => [
      ...(key ? [key] : []),
      ...pendingAt(nowMs).map((request) => joinRequestAttention(request, nowMs)),
      ...(pendingEnrollment(nowMs) && enrollment
        ? [
            {
              type: "attention",
              category: "system",
              kind: "openAuroIdBrowserRequest",
              severity: "warning",
              icon: "monitor",
              requiresAction: true,
              dismissal: null,
              signature: JSON.stringify([
                "enrollment",
                status.link.auroId,
                enrollment.role,
                enrollment.expiresAtMs,
              ]),
              label: t("aurotroneId.approveAnotherDevice"),
              detail: t("aurotroneId.joinRequestTimeLeft", {
                time: formatDurationHuman(enrollment.expiresAtMs - nowMs),
              }),
              action: {
                kind: "openAuroIdBrowserApproval",
                remote: status.channel === "tunnel",
                enrollment: true,
                label: t("aurotroneId.approveNewDevice"),
              },
            } satisfies SidebarAttentionItem,
          ]
        : []),
      ...pendingBrowsers(nowMs).map((request): SidebarAttentionItem => ({
        type: "attention",
        category: "system",
        kind: "openAuroIdBrowserRequest",
        severity: "warning",
        icon: "monitor",
        requiresAction: true,
        dismissal: null,
        signature: JSON.stringify(["member-browser", request.requestId, request.requestedAt]),
        label: t("aurotroneId.browserRequestClaim", {
          name: request.displayName || request.email || t("aurotroneId.browserRequestMember"),
        }),
        detail: [
          t("aurotroneId.browserRequestContext", {
            browser: request.label,
            time: formatDurationHuman(request.expiresAt * 1000 - nowMs),
          }),
          request.email && request.email !== request.displayName ? request.email : null,
          request.location
            ? t("aurotroneId.browserRequestLocation", { location: request.location })
            : null,
        ]
          .filter(Boolean)
          .join("\n"),
        meta: {
          status: t("aurotroneId.browserRequestUnverified"),
          context: t("aurotroneId.browserRequestContext", {
            browser: request.label,
            time: formatDurationHuman(request.expiresAt * 1000 - nowMs),
          }),
        },
        arrivedAtMs: request.requestedAt * 1000,
        action: {
          kind: "openAuroIdBrowserApproval",
          remote: status.channel === "tunnel",
          label: t("aurotroneId.approveNewDevice"),
        },
      })),
      ...(inventory?.role === "owner"
        ? (inventory.recoveryUses ?? [])
        : (link?.recoveryUses ?? [])
      ).map((use) => recoveryUseAttention(status.link.auroId, use)),
    ],
    nextChangeAt: (nowMs) => {
      const pending = [
        ...pendingAt(nowMs),
        ...(pendingEnrollment(nowMs) && enrollment ? [{ decideByMs: enrollment.expiresAtMs }] : []),
        ...pendingBrowsers(nowMs).map((request) => ({ decideByMs: request.expiresAt * 1000 })),
      ];
      return pending.length
        ? Math.min(
            ...pending.map((request) =>
              Math.min(request.decideByMs, nowMs + timeLeftRefreshMs(request.decideByMs - nowMs)),
            ),
          )
        : undefined;
    },
  };
}

export type SidebarHealthAttention = AurotroneIdAttention & {
  openAuroId: AurotroneIdAttention | null;
};

export function readSidebarHealthAttention(
  client: GatewayBrowserClient,
  current: () => boolean,
  enabled: boolean,
  status: () => ModelAuthStatusResult | null,
  agentId: () => string | null,
  previous: SidebarHealthAttention | null,
  publish: (attention: SidebarHealthAttention) => void,
): void {
  if (!current()) {
    return;
  }
  const attention: SidebarHealthAttention = {
    openAuroId: enabled ? (previous?.openAuroId ?? null) : null,
    items: (now) => [
      ...(attention.openAuroId?.items(now) ?? []),
      ...planDeadlineItems(status(), agentId(), now),
    ],
    nextChangeAt: (now) =>
      Math.min(attention.openAuroId?.nextChangeAt(now) ?? Infinity, nextChangeAt(status(), now)),
  };
  publish(attention);
  if (enabled) {
    void readAurotroneIdAttention(client, current)
      .then((openAuroId) => {
        if (openAuroId && current()) {
          attention.openAuroId = openAuroId;
          publish(attention);
        }
      })
      .catch(() => {});
  }
}
