import { normalizeOptionalString } from "@aurotrone/normalization-core/string-coerce";
import { resolveAgentAvatar } from "../../agents/identity-avatar.js";
import { resolveAgentIdentity } from "../../agents/identity.js";
import type { AurotroneConfig } from "../../config/types.aurotrone.js";
import type { OutboundIdentity } from "./identity-types.js";

export type { OutboundIdentity } from "./identity-types.js";

export function resolveAgentOutboundIdentity(
  cfg: AurotroneConfig,
  agentId: string,
): OutboundIdentity | undefined {
  const identity = resolveAgentIdentity(cfg, agentId);
  const avatar = resolveAgentAvatar(cfg, agentId);
  const name = normalizeOptionalString(identity?.name);
  const avatarUrl = normalizeOptionalString(avatar.kind === "remote" ? avatar.url : undefined);
  const emoji = normalizeOptionalString(identity?.emoji);
  const theme = normalizeOptionalString(identity?.theme);
  return name || avatarUrl || emoji || theme ? { name, avatarUrl, emoji, theme } : undefined;
}
