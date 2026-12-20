import {
  getRpcSourceIdentity,
  isRpcSourceActive,
  listRpcSourceEntries,
} from "../../sessions/session-controller.rpc-sources.js";
import type { GatewayWsClient } from "../server/ws-types.js";
import { aurotroneIdTunnelConnectionsOf } from "./tunnel-connections.js";

type AurotroneIdPeerRun = { runId: string; sessionKey: string };

export type AurotroneIdPeerActivity = {
  connections: number;
  lastSeenAt: number | null;
  runs: AurotroneIdPeerRun[];
};

export type AurotroneIdMemberActivityReader = {
  describe: (peerKeys: readonly string[]) => Record<string, AurotroneIdPeerActivity>;
};

function connectionActivityAt(client: GatewayWsClient): number | undefined {
  const times = [
    client.connectionLastActivityAt,
    client.personPresence?.lastActivityAt,
    client.personPresence?.onlineSince,
  ].filter((value): value is number => typeof value === "number");
  return times.length > 0 ? Math.max(...times) : undefined;
}

export function createAurotroneIdMemberActivity(params: {
  clients: () => Iterable<GatewayWsClient>;
  now?: () => number;
}): AurotroneIdMemberActivityReader {
  const now = params.now ?? Date.now;
  const lastSeen = new Map<string, number>();
  return {
    describe(peerKeys) {
      const activity = new Map<string, AurotroneIdPeerActivity>(
        peerKeys.map((key) => [key, { connections: 0, lastSeenAt: null, runs: [] }]),
      );
      const keyOfConnection = new Map<string, string>();
      for (const key of peerKeys) {
        for (const connId of aurotroneIdTunnelConnectionsOf([key])) {
          keyOfConnection.set(connId, key);
        }
      }
      for (const client of params.clients()) {
        const key = client.internal?.aurotroneIdPeerKey;
        const entry = key ? activity.get(key) : undefined;
        if (!key || !entry) {
          continue;
        }
        entry.connections += 1;
        keyOfConnection.set(client.connId, key);
        const seen = connectionActivityAt(client) ?? now();
        lastSeen.set(key, Math.max(lastSeen.get(key) ?? 0, seen));
      }
      for (const [runId, ref] of listRpcSourceEntries()) {
        const connectionId = ref.adapter.requester?.connectionId;
        const key = connectionId ? keyOfConnection.get(connectionId) : undefined;
        const entry = key ? activity.get(key) : undefined;
        if (!entry || !isRpcSourceActive(ref)) {
          continue;
        }
        entry.runs.push({ runId, sessionKey: getRpcSourceIdentity(ref).sessionKey });
      }
      for (const [key, entry] of activity) {
        entry.lastSeenAt = lastSeen.get(key) ?? null;
      }
      return Object.fromEntries(activity);
    },
  };
}
