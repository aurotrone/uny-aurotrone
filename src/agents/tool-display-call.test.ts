import { describe, expect, it } from "vitest";
import { stripAurotroneMcpToolPrefix, unwrapToolCallForDisplay } from "./tool-display-call.js";

it("stripAurotroneMcpToolPrefix strips only the loopback transport prefix", () => {
  expect(stripAurotroneMcpToolPrefix("mcp__aurotrone__memory_search")).toBe("memory_search");
  expect(stripAurotroneMcpToolPrefix("mcp_aurotrone_memory_search")).toBe("memory_search");
  expect(stripAurotroneMcpToolPrefix("memory_search")).toBe("memory_search");
  expect(stripAurotroneMcpToolPrefix("mcp__other__tool")).toBe("mcp__other__tool");
  expect(stripAurotroneMcpToolPrefix("mcp_other_tool")).toBe("mcp_other_tool");
});

describe("Tool Search display input", () => {
  it.each(
    [
      [" web_search ", "web_search"],
      ["aurotrone:core:read", "read"],
      ["mcp:docs:mcp__docs__search", "mcp__docs__search"],
      ["client:client:exec", "exec"],
      ["custom:tool", "custom:tool"],
    ].flatMap(([id, name]) =>
      ["dispatch_action", "tool_call"].map((dispatcher) => ({ id, name, dispatcher })),
    ),
  )("resolves $dispatcher/$id without changing the original call", ({ id, name, dispatcher }) => {
    const args = Object.freeze({ query: "Aurotrone release notes" });
    const call = Object.freeze({ name: dispatcher, args: Object.freeze({ id, args }) });
    expect(unwrapToolCallForDisplay(call)).toEqual({ name, args });
    expect(call.args).toEqual({ id, args });
  });

  it.each([undefined, null, [], "{}", {}, { id: "" }, { id: " " }, { id: 3 }])(
    "leaves invalid dispatcher input %j unchanged",
    (args) => {
      const call = { name: "tool_call", args };
      expect(unwrapToolCallForDisplay(call)).toBe(call);
    },
  );

  it.each(["web_search", "tool_search", "tool_describe", "mcp__other__tool_call", undefined])(
    "leaves %s unchanged",
    (name) => {
      const call = { name, args: { id: "read", args: { path: "/workspace/README.md" } } };
      expect(unwrapToolCallForDisplay(call)).toBe(call);
    },
  );

  it.each([undefined, null, [], "input", 3, new Date(0)])(
    "discards non-object inner input %j",
    (args) => {
      expect(unwrapToolCallForDisplay({ name: "tool_call", args: { id: "read", args } })).toEqual({
        name: "read",
        args: {},
      });
    },
  );
});
