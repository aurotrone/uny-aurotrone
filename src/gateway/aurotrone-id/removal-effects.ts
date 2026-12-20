import { revokeDeviceToken } from "../../infra/device-pairing-tokens.js";
import {
  getRpcSourceIdentity,
  listRpcSourceEntries,
  resolveRpcSourceSessionProgressState,
} from "../../sessions/session-controller.rpc-sources.js";
import { stopWorkStartedBy } from "../chat-abort-stop-work.js";
import { reconcileRevokedDeviceWorker } from "../device-worker-revocation.js";
import { clearRemovedNodeRuntimeState } from "../node-runtime-state.js";
import { dispatchGatewayRequestInProcess } from "../server-in-process-dispatch.js";
import type { GatewayRequestContext } from "../server-methods/types.js";
import { createSyntheticPluginRuntimeClient } from "../server-plugin-runtime-client.js";
import { invalidateGatewayPolicyClient } from "../server/ws-policy-close.js";
import type { GatewayWsClient } from "../server/ws-types.js";
import { removeNodePairings, reconcileNodePairings } from "./node-pairing.js";
import type { AurotroneIdConnectionCloseCause, AurotroneIdEffects } from "./service.js";
import {
  aurotroneIdTunnelConnectionsOf,
  setAurotroneIdRunOwnerConnections,
} from "./tunnel-connections.js";

type EffectsLogger = { warn: (message: string) => void };

const CLOSE_POLICIES: Record<
  AurotroneIdConnectionCloseCause,
  { reason: string; code: number; message: string }
> = {
  removed: { reason: "aurotrone-id-removed", code: 1008, message: "removed from this auro" },
  "signed-out": {
    reason: "aurotrone-id-signed-out",
    code: 1008,
    message: "signed out of Aurotrone ID",
  },
};

function runOwnerConnections(): Set<string> {
  const owners = new Set<string>();
  for (const [, ref] of listRpcSourceEntries()) {
    const owner = ref.adapter.requester?.connectionId;
    if (owner) {
      owners.add(owner);
    }
  }
  return owners;
}

export function createAurotroneIdRemovalEffects(params: {
  clients: () => Iterable<GatewayWsClient>;
  context: () => GatewayRequestContext;
  log: EffectsLogger;
}): AurotroneIdEffects {
  const byConnection = new Map<string, GatewayWsClient>();
  setAurotroneIdRunOwnerConnections(runOwnerConnections);
  const clearRemovedNodes = async (deviceIds: readonly string[]) => {
    const context = params.context();
    for (const deviceId of deviceIds) {
      context.invalidateClientsForDevice?.(deviceId, {
        role: "node",
        reason: "device-pair-removed",
      });
      try {
        clearRemovedNodeRuntimeState({ nodeId: deviceId, context });
        await reconcileRevokedDeviceWorker(context, deviceId);
        context.broadcast(
          "node.pair.resolved",
          { requestId: "", nodeId: deviceId, decision: "removed", ts: Date.now() },
          { dropIfSlow: true },
        );
      } finally {
        context.disconnectClientsForDevice?.(deviceId, { role: "node" });
      }
    }
  };
  return {
    async cancelProfileWork(profileId) {
      await stopWorkStartedBy(params.context(), { profileId, stopReason: "access-reduced" });
    },
    async removeNodePairings(peerKeys) {
      await clearRemovedNodes(await removeNodePairings(peerKeys));
    },
    async reconcileNodePairings(isCurrent) {
      await clearRemovedNodes(await reconcileNodePairings(isCurrent));
    },
    captureConnections(peerKeys) {
      const ids = new Set<string>();
      for (const client of params.clients()) {
        const peerKey = client.internal?.aurotroneIdPeerKey;
        if (peerKey && peerKeys.includes(peerKey)) {
          ids.add(client.connId);
          byConnection.set(client.connId, client);
        }
      }
      for (const id of aurotroneIdTunnelConnectionsOf(peerKeys)) {
        ids.add(id);
      }
      return [...ids];
    },

    async cancelRuns(connectionIds) {
      const context = params.context();
      const client = createSyntheticPluginRuntimeClient({ scopes: ["operator.admin"] });
      let cancelled = 0;
      for (const [runId, ref] of listRpcSourceEntries()) {
        const owner = ref.adapter.requester?.connectionId;
        if (
          !owner ||
          !connectionIds.includes(owner) ||
          resolveRpcSourceSessionProgressState(ref) === undefined
        ) {
          continue;
        }
        const { sessionKey } = getRpcSourceIdentity(ref);
        try {
          await dispatchGatewayRequestInProcess(
            "chat.abort",
            { sessionKey, runId },
            { context, client },
          );
          cancelled += 1;
        } catch (error) {
          params.log.warn(`aurotrone-id: could not cancel run ${runId}: ${String(error)}`);
        }
      }
      return cancelled;
    },

    closeConnections(connectionIds, cause = "removed") {
      const policy = CLOSE_POLICIES[cause];
      for (const id of connectionIds) {
        const client = byConnection.get(id);
        byConnection.delete(id);
        if (client) {
          invalidateGatewayPolicyClient(client, policy);
        }
      }
    },

    async revokeDeviceTokens(tokens) {
      const revoked: Array<(typeof tokens)[number]> = [];
      for (const token of tokens) {
        try {
          const result = await revokeDeviceToken({ deviceId: token.deviceId, role: token.role });
          if (result.ok || result.reason === "unknown-device-or-role") {
            revoked.push(token);
          } else {
            params.log.warn(`aurotrone-id: could not revoke a device token (${result.reason})`);
          }
        } catch (error) {
          params.log.warn(`aurotrone-id: could not revoke a device token: ${String(error)}`);
        }
      }
      return revoked;
    },
  };
}
