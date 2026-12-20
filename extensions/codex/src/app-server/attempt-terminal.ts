import type { AgentHarnessAttemptResult } from "aurotrone/plugin-sdk/agent-harness-runtime";
import type { TranscriptEntryAnchor } from "aurotrone/plugin-sdk/session-transcript-runtime";

export type EmbeddedRunAttemptResult = Extract<AgentHarnessAttemptResult, { terminal: unknown }> & {
  contextEngineTerminalAnchor?: TranscriptEntryAnchor;
};
export type AttemptFailureSource = Extract<
  EmbeddedRunAttemptResult["terminal"],
  { kind: "failed" }
>["source"];
export type AttemptSettlementWarning = NonNullable<
  Extract<EmbeddedRunAttemptResult["terminal"], { kind: "ok" }>["settlementWarning"]
>;
export { agentHarnessAttemptTerminal as attemptTerminal } from "aurotrone/plugin-sdk/agent-harness-runtime";
