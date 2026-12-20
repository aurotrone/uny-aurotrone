import type { EmbeddedRunAttemptParamsV3 } from "aurotrone/plugin-sdk/agent-harness-runtime";
import type { ToolGrantOptions } from "aurotrone/plugin-sdk/agent-harness-tool-runtime";

export type CodexRunAttemptParams = EmbeddedRunAttemptParamsV3 & ToolGrantOptions;
