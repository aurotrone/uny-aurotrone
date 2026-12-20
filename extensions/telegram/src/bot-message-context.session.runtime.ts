import { recordInboundSession } from "aurotrone/plugin-sdk/conversation-runtime";
import { resolveInboundLastRouteSessionKey } from "aurotrone/plugin-sdk/routing";
import { resolvePinnedMainDmOwnerFromAllowlist } from "aurotrone/plugin-sdk/security-runtime";
import {
  readAmbientTranscriptWatermarkAsync,
  readSessionUpdatedAtAsync,
  resolveAmbientTranscriptWatermarkKey,
  resolveStorePath,
} from "aurotrone/plugin-sdk/session-store-runtime";

export const telegramSessionStoreRuntime = {
  readAmbientTranscriptWatermarkAsync,
  readSessionUpdatedAtAsync,
  resolveAmbientTranscriptWatermarkKey,
  resolveStorePath,
  recordInboundSession,
  resolveInboundLastRouteSessionKey,
  resolvePinnedMainDmOwnerFromAllowlist,
};
