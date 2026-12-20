import type { ChannelAccountSnapshot } from "aurotrone/plugin-sdk/channel-contract";
import { channelReadyPatch } from "aurotrone/plugin-sdk/gateway-runtime";

type DiscordMonitorStatusPatch = Pick<
  ChannelAccountSnapshot,
  | "connected"
  | "lastEventAt"
  | "lastTransportActivityAt"
  | "lastConnectedAt"
  | "lastDisconnect"
  | "lastInboundAt"
  | "lastError"
  | "terminalDisconnect"
  | "busy"
  | "activeRuns"
  | "lastRunActivityAt"
> & {
  lifecycle?: "ready" | "recovering" | "blocked";
};

export type DiscordMonitorStatusSink = (patch: DiscordMonitorStatusPatch) => void;

export function createDiscordReadyStatusPatch(at: number = Date.now()) {
  return channelReadyPatch({
    lastConnectedAt: at,
    lastEventAt: at,
    lastDisconnect: null,
  });
}
