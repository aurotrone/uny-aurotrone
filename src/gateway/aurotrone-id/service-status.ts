import type { GatewayAurotroneIdConfig } from "../../config/types.gateway.js";
import type { BoundKeyRefusal } from "./tunnel-child/keyfile.js";
import type { TunnelSupervisorStatus } from "./tunnel-supervisor.js";

export type AurotroneIdStatus =
  | { state: "off" }
  | { state: "unconfigured"; missing: Array<keyof GatewayAurotroneIdConfig> }
  | { state: "on"; tunnel: TunnelSupervisorStatus }
  | { state: "keys_refused"; key: "endpoint" | "gateway"; reason: BoundKeyRefusal }
  | { state: "failed"; reason: string }
  /**
   * V2 only: remote access waits for this auro's registration. `held_elsewhere`: another copy holds it.
   * `stale`: this copy is older than Discovery's state. `unreachable`: Discovery did not answer.
   * `checking`: the first answer is pending.
   */
  | {
      state: "standby";
      reason: "held_elsewhere" | "stale" | "unreachable" | "checking";
      hostname?: string;
    };

export function openAuroIdTunnelStatus(tunnel: TunnelSupervisorStatus): AurotroneIdStatus {
  return tunnel.state === "key_refused"
    ? { state: "keys_refused", key: "endpoint", reason: tunnel.reason }
    : { state: "on", tunnel };
}
