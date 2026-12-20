import type { SessionCreatedActor } from "../config/sessions/session-entry-provenance.js";
import type { AurotroneConfig } from "../config/types.aurotrone.js";
import { decideChannelOwnerPrincipal } from "../gateway/operator-admission.js";
import { readCanonicalUserChannelIdentityProfileId } from "../state/user-channel-identity-operations.js";
import type { CronStoredJob } from "./types.js";

export async function resolveCronCreatorActor(
  cfg: AurotroneConfig,
  job: Pick<CronStoredJob, "toolsAllowProvenance">,
  actor: SessionCreatedActor | undefined,
): Promise<SessionCreatedActor | undefined> {
  const requester =
    actor?.type === "human" && actor.source === "channel"
      ? job.toolsAllowProvenance?.channelRequester
      : undefined;
  if (!requester) {
    return actor;
  }
  const sender = {
    channelId: requester.channel,
    accountId: requester.accountId,
    senderId: requester.senderId,
  };
  if (decideChannelOwnerPrincipal(cfg, sender)) {
    return undefined;
  }
  const profileId = await readCanonicalUserChannelIdentityProfileId(sender);
  return profileId ? { type: "human", source: "profile", id: profileId } : actor;
}
