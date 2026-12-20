import { beforeEach, describe, expect, it, vi } from "vitest";
import type { createAurotroneTools } from "../agents/aurotrone-tools.js";
import type { MemoryAudience } from "../plugins/memory-provider-types.js";

const createTools = vi.hoisted(() =>
  vi.fn((_args: Parameters<typeof createAurotroneTools>[0]): unknown[] => []),
);

// mock-isolation: Observe plugin tool options without constructing plugin or channel tools.
vi.mock("../agents/aurotrone-tools.js", () => ({
  createAurotroneToolsAsync: async (...args: Parameters<typeof createTools>) => createTools(...args),
}));

import { resolveGatewayScopedTools } from "./tool-resolution.js";

const memoryAudience: MemoryAudience = Object.freeze({ kind: "owner-private", agentId: "main" });

describe("resolveGatewayScopedTools memory audience", () => {
  beforeEach(() => {
    createTools.mockClear();
  });

  it.each([
    { surface: "loopback" as const, expected: memoryAudience },
    { surface: "http" as const, expected: undefined },
  ])("gives $surface plugin tools the audience $expected", async ({ surface, expected }) => {
    await resolveGatewayScopedTools({
      cfg: {},
      sessionKey: "agent:main:telegram:direct:owner",
      senderIsOwner: true,
      surface,
      memoryAudience,
    });

    expect(createTools).toHaveBeenCalledOnce();
    expect(createTools.mock.calls[0]?.[0]?.memoryAudience).toBe(expected);
  });
});

describe("resolveGatewayScopedTools input provenance", () => {
  beforeEach(() => {
    createTools.mockClear();
  });

  it("gives loopback plugin tools the run id and the grant's input provenance", async () => {
    const inputProvenance = {
      kind: "internal_system" as const,
      sourceTool: "exec",
      runId: "owner",
    };
    await resolveGatewayScopedTools({
      cfg: {},
      sessionKey: "agent:main:telegram:direct:owner",
      runId: "wake-run",
      senderIsOwner: false,
      surface: "loopback",
      inputProvenance,
    });

    expect(createTools).toHaveBeenCalledOnce();
    expect(createTools.mock.calls[0]?.[0]).toMatchObject({ runId: "wake-run", inputProvenance });
  });
});
