import { normalizeProfileEmail } from "../../state/user-profile-email.kernel.js";
import { classifyTailscaleLogin } from "../../state/user-profiles-tailscale-login.js";
import type { AurotroneIdAccount } from "../aurotrone-id/auro-store.js";
import type { GatewayRequestHandlerOptions } from "./types.js";

function connectionVerifiedEmail(client: GatewayRequestHandlerOptions["client"]) {
  const login = client?.authenticatedUserId;
  if (!login || client.authenticatedUserIsTailscaleProvider) {
    return undefined;
  }
  const classified = classifyTailscaleLogin(login);
  return classified.kind === "email" ? normalizeProfileEmail(classified.email) : undefined;
}

function matchesConnectionEmail(
  client: GatewayRequestHandlerOptions["client"],
  account: AurotroneIdAccount,
) {
  const own = connectionVerifiedEmail(client);
  return Boolean(
    own &&
    account.emailVerified === true &&
    account.email?.trim() &&
    normalizeProfileEmail(account.email) === own,
  );
}

export async function resolveVerifiedProfileLink(
  opts: GatewayRequestHandlerOptions,
  profileId: string,
  account: AurotroneIdAccount,
  assertCurrent: () => void,
) {
  const { readAurotroneIdLinkedProfile, readAurotroneIdLinksOfProfile } =
    await import("../../state/user-profile-aurotrone-id.js");
  const binding = await readAurotroneIdLinkedProfile(account.sub);
  if (binding) {
    return binding.profileId === profileId ? "linked" : "linked_elsewhere";
  }
  if ((await readAurotroneIdLinksOfProfile(profileId)).length > 0) {
    return "profile_linked";
  }
  if (!matchesConnectionEmail(opts.client, account)) {
    return "link_approval_required";
  }
  const { linkCanonicalAurotroneIdUserProfile } =
    await import("../../state/user-profile-aurotrone-id.js");
  const linked = await linkCanonicalAurotroneIdUserProfile(
    { profileId, accountId: account.sub, email: account.email },
    { assertCurrent },
  );
  return linked.ok ? "linked" : linked.code;
}
