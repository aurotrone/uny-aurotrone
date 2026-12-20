import { expect, it } from "vitest";
import type { AurotroneConfig } from "../config/types.aurotrone.js";
import type { GatewayRequestContext } from "./server-methods/types.js";
import { resolveSessionMutationTargets } from "./session-sharing-target-input.js";

const cfg = {
  agents: {
    ownership: "explicit",
    defaults: { systemAgent: { agentId: "ops" } },
    entries: { main: {}, ops: {} },
  },
} as AurotroneConfig;

it.each([
  [{ mode: "now", text: "x" }, [{ agentId: "ops", sessionKey: "agent:ops:main" }]],
  [
    { mode: "now", text: "x", agentId: "main" },
    [{ agentId: "main", sessionKey: "agent:main:main" }],
  ],
  [
    { mode: "now", text: "x", sessionKey: "agent:main:named" },
    [{ sessionKey: "agent:main:named" }],
  ],
])("admits wake %j in the session it runs in", (requestParams, expected) => {
  expect(
    resolveSessionMutationTargets({
      method: "wake",
      requestParams,
      context: { getRuntimeConfig: () => cfg } as GatewayRequestContext,
    }),
  ).toEqual(expected);
});
