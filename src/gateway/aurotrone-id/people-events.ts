import { onGatewayWorkMetricsChanged } from "../../infra/gateway-work-metrics-events.js";
import { GATEWAY_EVENT_ID_PEOPLE_CHANGED } from "../events.js";
import { authorizeOperatorScopesForMethod } from "../method-scopes.js";
import type { GatewayBroadcastToConnIdsFn } from "../server-broadcast-types.js";
import type { GatewayClientRegistry } from "../server/client-registry.js";
import { resolveAurotroneIdClientChannel, resolveAurotroneIdClientPeerKey } from "./channel.js";
import type { AurotroneIdService } from "./service.js";

export function startAurotroneIdPeopleEvents(params: {
  clients: GatewayClientRegistry;
  service: AurotroneIdService;
  broadcastToConnIds: GatewayBroadcastToConnIdsFn;
  log: { warn: (message: string) => void };
}): { stop: () => void } {
  let stopped = false;
  const publish = async (payload: { activityOnly?: true }) => {
    const candidates = await Promise.all(
      [...params.clients].map(async (client) => ({
        client,
        currentOwner: await params.service.prepareOwnerClientCheck(
          resolveAurotroneIdClientChannel(client),
          resolveAurotroneIdClientPeerKey(client),
        ),
      })),
    );
    if (stopped) {
      return;
    }
    const connIds = new Set(
      candidates
        .filter(
          ({ client, currentOwner }) =>
            params.clients.has(client) &&
            !client.invalidated &&
            client.connectionKind !== "worker" &&
            !client.connectionSignal?.aborted &&
            (client.connect.role ?? "operator") === "operator" &&
            authorizeOperatorScopesForMethod("aurotroneId.people", client.connect.scopes ?? [])
              .allowed &&
            currentOwner(),
        )
        .map(({ client }) => client.connId),
    );
    if (connIds.size > 0) {
      params.broadcastToConnIds(GATEWAY_EVENT_ID_PEOPLE_CHANGED, payload, connIds);
    }
  };
  const changed = (payload: { activityOnly?: true }) => () => {
    void publish(payload).catch((error: unknown) =>
      params.log.warn(`aurotrone-id: People invalidation failed: ${String(error)}`),
    );
  };
  const activityChanged = changed({ activityOnly: true });
  const unsubscribe = [
    params.service.onPeopleChanged(changed({})),
    params.clients.subscribeChanges(activityChanged),
    onGatewayWorkMetricsChanged(activityChanged),
  ];
  return {
    stop: () => {
      stopped = true;
      unsubscribe.forEach((stop) => stop());
    },
  };
}
