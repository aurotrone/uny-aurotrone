import { isIrohEndpointKey } from "../../../packages/aurotrone-id-protocol/src/index.js";
import type { AurotroneIdAuthority } from "./authority.js";
import {
  auroOriginOfRecord,
  setAurotroneIdAuroOriginResolver,
  setAurotroneIdLinkOriginResolver,
} from "./auro-origin.js";
import { setAurotroneIdOwnerAccountResolver } from "./owner-account.js";
import type { PublishOutcome } from "./publisher.js";
import type { AurotroneIdStatus } from "./service-status.js";
import {
  type ScheduledOwnerLookup,
  setAurotroneIdTunnelPrincipalLookup,
  setAurotroneIdMemberAccountLookup,
  setAurotroneIdNodeDescriptionLookup,
  setAurotroneIdTunnelActivityRecorder,
  setAurotroneIdTunnelPrincipalResolver,
} from "./tunnel-principal.js";

const LINK_REFUSALS = new Set(["binding_superseded", "keys_missing", "key_mismatch"]);

export function createTunnelPrincipalPublisher(params: {
  authority: () => Promise<AurotroneIdAuthority>;
  current: () => AurotroneIdAuthority | undefined;
  enabled: () => boolean;
  scheduledOwner: ScheduledOwnerLookup;
  status: () => AurotroneIdStatus;
  warn: (message: string) => void;
}) {
  let linkRefused = false;
  const serving = () => {
    const status = params.status();
    return (
      !linkRefused &&
      status.state === "on" &&
      status.tunnel.state !== "stopped" &&
      status.tunnel.state !== "unavailable"
    );
  };
  return {
    observePublication(outcome: PublishOutcome): PublishOutcome {
      if (outcome.state === "published") {
        linkRefused = false;
      } else if (outcome.state === "failed" && LINK_REFUSALS.has(outcome.code)) {
        linkRefused = true;
      }
      return outcome;
    },
    publish(): void {
      if (!params.enabled()) {
        return;
      }
      setAurotroneIdMemberAccountLookup(
        (accountId) =>
          params.enabled() &&
          (Object.hasOwn(params.current()?.current()?.authority?.members ?? {}, accountId) ||
            params
              .current()
              ?.current()
              ?.client_trust?.subjects.some(
                (s) => s.member && s.registration.accountId === accountId,
              ) === true),
      );
      setAurotroneIdTunnelPrincipalResolver(async (peerKey) => {
        const owner = await params.authority();
        if (!params.enabled()) {
          return undefined;
        }
        const principal = await owner.resolvePeer(peerKey);
        if (principal) {
          void owner
            .recordSeen(peerKey)
            .catch((error: unknown) =>
              params.warn(`aurotrone-id: could not record device activity: ${String(error)}`),
            );
        }
        return principal;
      });
      setAurotroneIdTunnelPrincipalLookup(
        (peerKey) => (params.enabled() ? params.current()?.currentPeer(peerKey) : undefined),
        async () => {
          if (params.enabled()) {
            await params.authority();
          }
        },
        params.scheduledOwner,
      );
      setAurotroneIdNodeDescriptionLookup((peerKey) =>
        params.enabled() && isIrohEndpointKey(peerKey)
          ? (params
              .current()
              ?.current()
              ?.client_trust?.nodes?.find((n) => n.peerKey === peerKey)?.description ??
            params.current()?.current()?.authority?.nodes[peerKey]?.description)
          : undefined,
      );
      setAurotroneIdTunnelActivityRecorder((peerKey) => {
        if (params.enabled()) {
          void params
            .current()
            ?.recordSeen(peerKey)
            .catch((error: unknown) =>
              params.warn(`aurotrone-id: could not record device activity: ${String(error)}`),
            );
        }
      });
      setAurotroneIdAuroOriginResolver(() =>
        params.enabled() ? auroOriginOfRecord(params.current()?.current()) : undefined,
      );
      setAurotroneIdLinkOriginResolver(() => {
        const record = params.current()?.current();
        return params.enabled() &&
          serving() &&
          record?.binding &&
          record.discovery.published_binding_seq >= record.binding.body.binding_seq
          ? auroOriginOfRecord(record)
          : undefined;
      });
      setAurotroneIdOwnerAccountResolver(() =>
        params.enabled()
          ? (params.current()?.current()?.client_trust?.publicBinding?.accountId ??
            params.current()?.current()?.discovery.owner_account_id ??
            undefined)
          : undefined,
      );
    },
    stop(): void {
      setAurotroneIdMemberAccountLookup(undefined);
      setAurotroneIdNodeDescriptionLookup(undefined);
      setAurotroneIdTunnelActivityRecorder(undefined);
      setAurotroneIdTunnelPrincipalResolver(undefined);
      setAurotroneIdTunnelPrincipalLookup(undefined);
      setAurotroneIdAuroOriginResolver(undefined);
      setAurotroneIdLinkOriginResolver(undefined);
      setAurotroneIdOwnerAccountResolver(undefined);
    },
  };
}
