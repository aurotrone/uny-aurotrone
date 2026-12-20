import { buildChannelConfigSchema } from "aurotrone/plugin-sdk/channel-config-schema";
import { validateJsonSchemaValue } from "aurotrone/plugin-sdk/json-schema-runtime";
import { describe, expect, it } from "vitest";
import { TwitchConfigSchema } from "./config-schema.js";

function validateTwitchConfig(value: unknown): boolean {
  const schema = buildChannelConfigSchema(TwitchConfigSchema).schema;
  const result = validateJsonSchemaValue({
    schema,
    value,
  });
  if (!result.ok) {
    throw new Error(`expected valid Twitch config: ${JSON.stringify(result.errors)}`);
  }
  return true;
}

describe("TwitchConfigSchema JSON schema", () => {
  it("accepts single-account channel config with base fields", () => {
    expect(
      validateTwitchConfig({
        enabled: false,
        username: "aurotrone",
        accessToken: "oauth:test",
        clientId: "test-client-id",
        channel: "aurotrone-test",
      }),
    ).toBe(true);
  });

  it("accepts multi-account channel config with defaultAccount", () => {
    expect(
      validateTwitchConfig({
        enabled: true,
        defaultAccount: "stream",
        accounts: {
          stream: {
            username: "aurotrone",
            accessToken: "oauth:test",
            clientId: "test-client-id",
            channel: "aurotrone-test",
          },
        },
      }),
    ).toBe(true);
  });
});
