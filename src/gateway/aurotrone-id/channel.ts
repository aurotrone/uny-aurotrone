import type { Channel } from "../../../packages/aurotrone-id-protocol/src/index.js";
import type { GatewayClient } from "../server-methods/client-types.js";
import { resolveAuthenticatedPersonalGatewayProfileId } from "../server-methods/gateway-personal-caller.js";

export function resolveAurotroneIdClientChannel(
  client: Pick<GatewayClient, "internal"> | null | undefined,
): Exclude<Channel, "mailbox"> | undefined {
  if (client?.internal?.aurotroneIdPeerKey) {
    return "tunnel";
  }
  return client?.internal?.isLocalClient === true ? "local_operator" : undefined;
}

export function resolveAurotroneIdClientPeerKey(
  client: Pick<GatewayClient, "internal"> | null | undefined,
): string | undefined {
  return client?.internal?.aurotroneIdPeerKey;
}

export function resolveAurotroneIdSignInRoute(
  client: GatewayClient | null | undefined,
): "popup" | "device" | null {
  const channel = resolveAurotroneIdClientChannel(client);
  if (channel === "local_operator") {
    return "popup";
  }
  if (!client || channel === "tunnel" || client.internal?.remoteIngressPrincipal) {
    return null;
  }
  return resolveAuthenticatedPersonalGatewayProfileId(client) ? "device" : null;
}
