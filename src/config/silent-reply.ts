import { normalizeLowercaseStringOrEmpty } from "@aurotrone/normalization-core/string-coerce";
import {
  classifySilentReplyConversationType,
  resolveSilentReplyPolicyFromPolicies,
  type SilentReplyConversationType,
  type SilentReplyPolicy,
} from "../shared/silent-reply-policy.js";
import type { AurotroneConfig } from "./types.aurotrone.js";

export function resolveSilentReplySettings(params: {
  cfg?: AurotroneConfig;
  sessionKey?: string;
  surface?: string;
  conversationType?: SilentReplyConversationType;
}): {
  policy: SilentReplyPolicy;
} {
  const conversationType = classifySilentReplyConversationType(params);
  const normalizedSurface = normalizeLowercaseStringOrEmpty(params.surface);
  const surface = normalizedSurface ? params.cfg?.surfaces?.[normalizedSurface] : undefined;
  return {
    policy: resolveSilentReplyPolicyFromPolicies({
      conversationType,
      defaultPolicy: params.cfg?.agents?.defaults?.silentReply,
      surfacePolicy: surface?.silentReply,
    }),
  };
}
