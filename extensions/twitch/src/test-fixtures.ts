import { afterEach, beforeEach, vi } from "vitest";
import type { AurotroneConfig } from "../runtime-api.js";

export const BASE_TWITCH_TEST_ACCOUNT = {
  username: "testbot",
  clientId: "test-client-id",
  channel: "#testchannel",
};

export function makeTwitchChannelTestConfig<T>(twitch: T) {
  return { channels: { twitch } };
}

export function makeTwitchTestConfig(account: Record<string, unknown>): AurotroneConfig {
  return makeTwitchChannelTestConfig({
    accounts: { default: account },
  }) as unknown as AurotroneConfig;
}

export function installTwitchTestHooks() {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });
}
