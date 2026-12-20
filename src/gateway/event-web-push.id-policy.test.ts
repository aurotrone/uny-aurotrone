import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createDeferred } from "../../test/helpers/promise.js";
import { setRuntimeConfigSnapshot } from "../config/runtime-snapshot.js";
import { upsertSessionEntryCore } from "../config/sessions/session-accessor.js";
import type { AurotroneConfig } from "../config/types.aurotrone.js";
import type { BoundWebPushSubscription } from "../infra/push-web.js";
import { linkAurotroneIdUserProfile } from "../state/user-profile-aurotrone-id.worker.js";
import { setUserProfileRole } from "../state/user-profile-writes.worker.js";
import { ensureProfileForEmail } from "../state/user-profiles.js";
import { withAurotroneTestState } from "../test-utils/aurotrone-test-state.js";
import { createWebPushNotificationDestination } from "./event-web-push.js";
import { makeSubscription, pairedOperator } from "./event-web-push.recipients.test-support.js";
import { createNotificationDelivery } from "./notification-delivery.js";
import { aurotroneIdAttentionIntent } from "./notification-intent.js";
import { setDeviceTokenBindingOwner } from "./aurotrone-id/device-token-binding.js";
import {
  setAurotroneIdMemberAccountLookup,
  setAurotroneIdTunnelPrincipalLookup,
  type AurotroneIdTunnelPrincipal,
} from "./aurotrone-id/tunnel-principal.js";

const mocks = vi.hoisted(() => ({ subscriptions: vi.fn(), paired: vi.fn(), send: vi.fn() }));
let authorityCompleted = createDeferred();

// mock-isolation: Select synthetic paired subscriptions and capture provider delivery.
vi.mock("../infra/push-web.js", () => ({
  getWebPushEventBindings: (async (mayNotify) => {
    const subscriptions: readonly BoundWebPushSubscription[] = await mocks.subscriptions();
    if (!subscriptions.some(mayNotify)) {
      authorityCompleted.resolve();
      return undefined;
    }
    return {
      subscriptions,
      withCurrent: async (prepare, start) => {
        if (prepare) {
          await prepare();
        }
        try {
          return start(
            (await mocks.subscriptions()).filter((current: BoundWebPushSubscription) =>
              subscriptions.some(
                (original) =>
                  original.subscriptionId === current.subscriptionId &&
                  original.userProfileId === current.userProfileId &&
                  original.deviceId === current.deviceId,
              ),
            ),
          );
        } finally {
          authorityCompleted.resolve();
        }
      },
    };
  }) satisfies typeof import("../infra/push-web.js").getWebPushEventBindings,
  prepareWebPushNotificationSender: async () => mocks.send,
}));
vi.mock("../infra/device-pairing-worker.js", async (importOriginal) => {
  const { pairingSnapshot } = await import("./event-web-push.recipients.test-support.js");
  return {
    ...(await importOriginal<typeof import("../infra/device-pairing-worker.js")>()),
    withCurrentDevicePairingSnapshot: pairingSnapshot(mocks.paired),
  };
});

function setAdminBrowsers(...subscriptions: BoundWebPushSubscription[]) {
  mocks.subscriptions.mockReturnValue(subscriptions);
  mocks.paired.mockReturnValue(
    subscriptions.map(({ deviceId }) => pairedOperator(deviceId, ["operator.admin"])),
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.send.mockResolvedValue([]);
  authorityCompleted = createDeferred();
});
afterEach(() => {
  setDeviceTokenBindingOwner(undefined);
  setAurotroneIdTunnelPrincipalLookup(undefined);
  setAurotroneIdMemberAccountLookup(undefined);
});

describe("Web Push ID canonical profile policy", () => {
  it.each([
    "none",
    "view",
    "default view",
    "unknown role",
    "removed",
    "off",
    "scope removed",
    "definitions only",
    "owner",
  ] as const)(
    "uses canonical profile roles and current ID membership for completion delivery: %s",
    async (membership) => {
      await withAurotroneTestState({ scenario: "minimal" }, async () => {
        const creator = ensureProfileForEmail("push-creator@example.test");
        const recipient = ensureProfileForEmail("push-recipient@example.test");
        linkAurotroneIdUserProfile(
          { profileId: recipient.id, accountId: "account", email: null },
          {},
        );
        setAurotroneIdMemberAccountLookup(
          (accountId) =>
            accountId === "account" &&
            membership !== "removed" &&
            membership !== "off" &&
            membership !== "owner",
        );
        setUserProfileRole(
          recipient.id,
          membership === "owner"
            ? "restricted"
            : membership === "removed" || membership === "off"
              ? "admin"
              : membership === "unknown role"
                ? "missing"
                : membership === "definitions only" || membership === "default view"
                  ? null
                  : "member",
        );
        const cfg: AurotroneConfig = {
          gateway: {
            aurotroneId: { enabled: membership !== "off" },
            roles: {
              ...(membership === "definitions only"
                ? {}
                : { default: membership === "default view" ? "member" : "restricted" }),
              definitions: {
                admin: { scopes: ["operator.admin"], sessions: { others: "write" }, agents: "*" },
                restricted: {
                  scopes: ["operator.read"],
                  sessions: { others: "none" },
                  agents: "*",
                },
                member: {
                  scopes: membership === "scope removed" ? [] : ["operator.read"],
                  sessions: {
                    others:
                      membership === "view" ||
                      membership === "default view" ||
                      membership === "scope removed"
                        ? "view"
                        : "none",
                  },
                  agents: "*",
                },
              },
            },
          },
        };
        setRuntimeConfigSnapshot(cfg);
        const sessionKey = "agent:main:foreign-push";
        await upsertSessionEntryCore(
          { agentId: "main", sessionKey },
          {
            sessionId: "foreign-push",
            updatedAt: 1,
            createdActor: { type: "human", source: "profile", id: creator.id },
          },
        );
        const idBrowser = makeSubscription("id-browser", recipient.id);
        const localBrowser = makeSubscription("local-browser", recipient.id);
        setAdminBrowsers(idBrowser, localBrowser);
        const peerKey = `iroh:${"a".repeat(64)}`;
        setDeviceTokenBindingOwner({
          lookup: (deviceId) => (deviceId === "id-browser" ? peerKey : undefined),
          record: async () => {},
          forget: async () => {},
          reportMismatch: () => {},
        });
        const principal: AurotroneIdTunnelPrincipal =
          membership === "owner"
            ? { kind: "owner", peerKey }
            : {
                kind: "member",
                peerKey,
                accountId: "account",
                role: "admin",
              };
        setAurotroneIdTunnelPrincipalLookup(
          membership === "off"
            ? undefined
            : () => (membership === "removed" ? undefined : principal),
        );
        createNotificationDelivery([createWebPushNotificationDestination(() => cfg)]).handleEvent(
          "cron",
          { action: "finished", status: "error", jobId: "membership-job" },
          { agentId: "main", sessionKeys: [sessionKey] },
        );
        await authorityCompleted.promise;
        const subscriptions =
          membership === "owner"
            ? [idBrowser]
            : membership === "view" || membership === "default view"
              ? [idBrowser, localBrowser]
              : membership === "removed" || membership === "off"
                ? [localBrowser]
                : [];
        if (subscriptions.length === 0) {
          expect(mocks.send).not.toHaveBeenCalled();
        } else {
          expect(mocks.send).toHaveBeenCalledExactlyOnceWith(
            expect.objectContaining({ subscriptions }),
          );
        }
      });
    },
  );
});

describe("Web Push Aurotrone ID owner alerts", () => {
  it.each([
    ["keys_missing", "Remote access is off: a key file is missing."],
    ["key_mismatch", "Remote access is off: a key file doesn't match."],
    ["binding_superseded", "Newer keys are in use for this auro."],
  ] as const)("sends %s recovery copy only to owner devices", async (reason, cause) => {
    await withAurotroneTestState({ scenario: "minimal" }, async () => {
      const owner = ensureProfileForEmail("push-owner@example.test");
      const cfg: AurotroneConfig = { gateway: { aurotroneId: { enabled: true } } };
      setRuntimeConfigSnapshot(cfg);
      const preferences = { enabled: true, label: "", agentIds: ["research"] };
      const ownerBrowser = makeSubscription("owner-browser", owner.id, preferences);
      const detailedBrowsers = (["identified", "detailed"] as const).map((detailLevel) =>
        makeSubscription(`${detailLevel}-browser`, owner.id, { ...preferences, detailLevel }),
      );
      const memberBrowser = makeSubscription("member-browser", owner.id);
      const localBrowser = makeSubscription("local-browser", owner.id);
      setAdminBrowsers(ownerBrowser, ...detailedBrowsers, memberBrowser, localBrowser);
      const peers: Record<string, string> = {
        "owner-browser": `iroh:${"b".repeat(64)}`,
        "member-browser": `iroh:${"c".repeat(64)}`,
        "identified-browser": `iroh:${"d".repeat(64)}`,
        "detailed-browser": `iroh:${"e".repeat(64)}`,
      };
      setDeviceTokenBindingOwner({
        lookup: (deviceId) => peers[deviceId],
        record: async () => {},
        forget: async () => {},
        reportMismatch: () => {},
      });
      setAurotroneIdTunnelPrincipalLookup((peerKey) =>
        peerKey === peers["member-browser"]
          ? { kind: "member", peerKey, accountId: "member", role: "admin" }
          : { kind: "owner", peerKey },
      );

      createNotificationDelivery([createWebPushNotificationDestination(() => cfg)]).deliver(
        aurotroneIdAttentionIntent({
          item: { kind: "keys", id: `keys:auro:${reason}`, reason },
          ownerProfileId: owner.id,
          isOwnerCurrent: () => true,
          isCurrent: () => true,
        }),
      );
      await authorityCompleted.promise;

      expect(mocks.send).toHaveBeenCalledTimes(2);
      expect(mocks.send).toHaveBeenCalledWith(
        expect.objectContaining({
          subscriptions: [ownerBrowser],
          payload: expect.objectContaining({
            title: "Aurotrone ID remote access needs attention",
            body: "Aurotrone ID needs your attention.",
            url: "?aurotroneId=move-keys",
          }),
        }),
      );
      expect(mocks.send).toHaveBeenCalledWith(
        expect.objectContaining({
          subscriptions: detailedBrowsers,
          payload: expect.objectContaining({
            title: "Aurotrone ID",
            body: `${cause} On the computer running Aurotrone, open the Control UI and choose “Move to new keys” from the account menu.`,
            url: "?aurotroneId=move-keys",
          }),
        }),
      );

      const delivery = createNotificationDelivery([
        createWebPushNotificationDestination(() => cfg),
      ]);
      const notice = aurotroneIdAttentionIntent({
        item: { kind: "kit-used", id: "auro:operation" },
        ownerProfileId: owner.id,
        isOwnerCurrent: () => true,
        isCurrent: () => true,
      });
      mocks.send.mockResolvedValueOnce([{ ok: false }]);
      expect(await delivery.deliverConfirmed(notice)).toBe(false);
      mocks.send.mockResolvedValueOnce([{ ok: true }]);
      expect(await delivery.deliverConfirmed(notice)).toBe(true);
      setAdminBrowsers(memberBrowser, localBrowser);
      expect(await delivery.deliverConfirmed(notice)).toBe(false);
    });
  });
});
