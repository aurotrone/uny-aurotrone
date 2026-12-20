import { afterEach, describe, expect, it } from "vitest";
import type { AurotroneConfig } from "../api.js";
import { makeTwitchChannelTestConfig } from "./test-fixtures.js";
import { resolveTwitchToken } from "./token.js";

describe("token", () => {
  const originalAccessToken = process.env.AUROTRONE_TWITCH_ACCESS_TOKEN;

  const mockSimplifiedConfig = makeTwitchChannelTestConfig({
    accessToken: "oauth:config-token",
  }) as unknown as AurotroneConfig;

  afterEach(() => {
    if (originalAccessToken === undefined) {
      delete process.env.AUROTRONE_TWITCH_ACCESS_TOKEN;
    } else {
      process.env.AUROTRONE_TWITCH_ACCESS_TOKEN = originalAccessToken;
    }
  });

  describe("resolveTwitchToken", () => {
    it("should prioritize config token over env var (simplified config)", () => {
      process.env.AUROTRONE_TWITCH_ACCESS_TOKEN = "oauth:env-token";

      const result = resolveTwitchToken(mockSimplifiedConfig, "default");

      expect(result.token).toBe("oauth:config-token");
    });

    it("should use env var when config token is empty (simplified config)", () => {
      process.env.AUROTRONE_TWITCH_ACCESS_TOKEN = "oauth:env-token";

      const configWithEmptyToken = makeTwitchChannelTestConfig({
        accessToken: "",
      }) as unknown as AurotroneConfig;

      const result = resolveTwitchToken(configWithEmptyToken, "default");

      expect(result.token).toBe("oauth:env-token");
    });

    it("should not use env var for non-default accounts (multi-account)", () => {
      process.env.AUROTRONE_TWITCH_ACCESS_TOKEN = "oauth:env-token";

      const configWithoutToken = makeTwitchChannelTestConfig({
        accounts: {
          secondary: {
            accessToken: "",
          },
        },
      }) as unknown as AurotroneConfig;

      const result = resolveTwitchToken(configWithoutToken, "secondary");

      expect(result.token).toBe("");
    });
  });
});
