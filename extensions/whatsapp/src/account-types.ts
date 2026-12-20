import type { AurotroneConfig } from "aurotrone/plugin-sdk/config-contracts";

export type WhatsAppAccountConfig = NonNullable<
  NonNullable<NonNullable<AurotroneConfig["channels"]>["whatsapp"]>["accounts"]
>[string];
