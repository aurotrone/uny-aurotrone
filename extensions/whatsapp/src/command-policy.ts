import type { ChannelPlugin } from "aurotrone/plugin-sdk/core";
import { resolveWhatsAppCommandOwnerKey } from "./normalize-target.js";

export const whatsappCommandPolicy: NonNullable<ChannelPlugin["commands"]> = {
  enforceOwnerForCommands: true,
  preferSenderE164ForCommands: true,
  resolveOwnerComparisonKey: resolveWhatsAppCommandOwnerKey,
  skipWhenConfigEmpty: true,
};
