import type { AurotroneConfig } from "aurotrone/plugin-sdk/config-contracts";

export type TelegramChannelConfig = NonNullable<
  NonNullable<AurotroneConfig["channels"]>["telegram"]
>;

export function makeTelegramConfig(
  telegram: TelegramChannelConfig,
  config: Omit<AurotroneConfig, "channels"> = {},
): AurotroneConfig {
  return {
    ...config,
    messages: {
      ...config.messages,
      inbound: { debounceMs: 0, ...config.messages?.inbound },
    },
    channels: { telegram },
  };
}

export function makeDirectTelegramConfig(
  storePath: string,
  telegramOverrides: TelegramChannelConfig = {},
): AurotroneConfig {
  return makeTelegramConfig(
    { dmPolicy: "open", allowFrom: ["*"], ...telegramOverrides },
    { session: { store: storePath } },
  );
}
