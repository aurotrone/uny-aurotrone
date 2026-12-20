import type { AurotroneConfig } from "aurotrone/plugin-sdk/config-contracts";

export type IMessageAccountConfig = Omit<
  NonNullable<NonNullable<AurotroneConfig["channels"]>["imessage"]>,
  "accounts" | "defaultAccount"
>;
