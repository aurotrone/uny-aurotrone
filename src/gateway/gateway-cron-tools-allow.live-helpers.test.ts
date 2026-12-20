import { expect, it } from "vitest";
import { makeAgentAssistantMessage } from "../agents/test-helpers/agent-message-fixtures.js";
import {
  type CronHistoryMessage,
  expectCronToolHistory,
} from "./gateway-cron-tools-allow.live-helpers.js";

const marker = "private-file-marker";
const answer = { role: "assistant", content: "NO_TOOLS" } as const;
const progress = {
  ...makeAgentAssistantMessage({ content: [{ type: "text", text: "Running it now." }] }),
  aurotroneStreamFallback: { source: "segment", itemId: "progress" },
};
function check(...messages: CronHistoryMessage[]) {
  expectCronToolHistory({ messages }, "codex", "", marker);
}

it("ignores projected progress only when comparing the empty-cap final answer", () => {
  check(progress, answer);
  expect(() => check({ ...answer, aurotroneStreamFallback: { source: "segment" } })).toThrow();
  expect(() =>
    check({ ...progress, aurotroneStreamFallback: { source: "final" } }, answer),
  ).toThrow();
});

it("still audits segment markers, tool calls and results for empty caps", () => {
  expect(() => check({ ...progress, content: [{ type: "text", text: marker }] }, answer)).toThrow();
  expect(() =>
    check(
      { ...progress, content: [{ type: "toolCall", id: "call", name: "read", arguments: {} }] },
      answer,
    ),
  ).toThrow();
  const result = {
    role: "toolResult" as const,
    toolCallId: "call",
    toolName: "read",
    content: [],
    isError: false,
    timestamp: 1,
    aurotroneStreamFallback: progress.aurotroneStreamFallback,
  };
  expect(() => check(result, answer)).toThrow();
  expect(() =>
    check({ ...result, toolName: "exec", content: [{ type: "text", text: marker }] }, answer),
  ).toThrow();
});
