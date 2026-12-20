import { describe, expect, it } from "vitest";
import type { AurotroneConfig } from "../config/types.aurotrone.js";
import { resolveSubagentRequesterAgentId } from "./subagent-requester-owner.js";

describe("resolveSubagentRequesterAgentId", () => {
  it("attributes a legacy bare requester row only to the persisted fixed-store owner", () => {
    const cfg = {
      session: { store: "/stores/shared.sqlite" },
      agents: {
        ownership: "explicit",
        defaults: { sessionStore: { agentId: "ops" } },
        entries: { ops: {}, research: {} },
      },
    } satisfies AurotroneConfig;

    expect(resolveSubagentRequesterAgentId(cfg, { requesterSessionKey: "global" })).toBe("ops");
    expect(
      resolveSubagentRequesterAgentId(cfg, {
        requesterSessionKey: "global",
        requesterAgentId: "research",
      }),
    ).toBe("research");
  });
});
