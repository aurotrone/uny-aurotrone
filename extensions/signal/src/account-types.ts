import type { AurotroneConfig } from "aurotrone/plugin-sdk/config-contracts";

type SignalChannelConfig = Exclude<NonNullable<AurotroneConfig["channels"]>["signal"], undefined>;

export type SignalAccountConfig = Omit<SignalChannelConfig, "accounts" | "defaultAccount">;

export type SignalTransportConfig = NonNullable<SignalChannelConfig["transport"]>;
