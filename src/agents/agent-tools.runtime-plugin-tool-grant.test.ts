import { expectDefined } from "@aurotrone/normalization-core";
import { expect, it, vi } from "vitest";
import type { AurotroneConfig } from "../config/types.aurotrone.js";
import { createPluginToolAllowlist } from "../plugins/tool-grant-allowlist.js";
import "./test-helpers/fast-bash-tools.js";
import "./test-helpers/fast-coding-tools.js";
import "./test-helpers/fast-aurotrone-tools.js";
import { createAurotroneCodingTools } from "./agent-tools.js";
import { prepareConversationCapabilityProfile } from "./conversation-capability-profile.js";
import { createAurotroneTools } from "./aurotrone-tools.js";

it("materializes additive runtime tools while preserving normal deny policy", async () => {
  const createAurotroneToolsMock = vi.mocked(createAurotroneTools);
  createAurotroneToolsMock.mockClear();
  const config: AurotroneConfig = { tools: { profile: "coding", deny: ["workboard_block"] } };

  createAurotroneCodingTools({
    config,
    conversationCapabilityProfile: await prepareConversationCapabilityProfile({
      config,
      runtimePluginToolGrant: {
        pluginId: "workboard",
        toolNames: ["workboard_heartbeat", "workboard_complete"],
      },
    }),
  });

  expect(createAurotroneToolsMock).toHaveBeenCalledTimes(1);
  const options = expectDefined(createAurotroneToolsMock.mock.lastCall?.[0], "tool options");
  expect(options.pluginToolAllowlist).not.toContain("workboard_heartbeat");
  expect(
    createPluginToolAllowlist(options.pluginToolAllowlist).allowsTool(
      "workboard",
      "workboard_heartbeat",
    ),
  ).toBe(true);
  expect(options).not.toHaveProperty("runtimePluginToolGrant");
  expect(options).toHaveProperty("runtimePluginToolOwnerId", "workboard");
  expect(options.pluginToolDenylist).toContain("workboard_block");
});
