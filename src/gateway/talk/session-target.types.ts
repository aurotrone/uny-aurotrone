import type { AurotroneConfig } from "../../config/types.aurotrone.js";

export type PreparedTalkSessionTarget = Readonly<{
  agentId: string;
  sessionKey: string;
  canonicalKey: string;
  storePath: string;
  assertCurrent(cfg: AurotroneConfig): void;
}>;
