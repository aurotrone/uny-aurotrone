import type {
  createAurotroneCodingTools,
  createAurotroneCodingToolsAsync,
} from "aurotrone/plugin-sdk/agent-harness";
import type {
  AgentHarnessAttemptParamsV2,
  AnyAgentTool,
  EmbeddedForegroundPromptContext,
} from "aurotrone/plugin-sdk/agent-harness-runtime";
import { expectTypeOf } from "vitest";

type Host = AgentHarnessAttemptParamsV2["hostCapabilities"];
type SyncHostFactory = NonNullable<Host["createToolSurface"]>;
type AsyncHostFactory = NonNullable<Host["createToolSurfaceAsync"]>;
type PublicOptions = NonNullable<Parameters<typeof createAurotroneCodingTools>[0]>;
type ReleasedHostFactory = (
  options: Omit<PublicOptions, "operationalRunInstance">,
  bindingOptions?: Readonly<{ cwd?: string }>,
) => AnyAgentTool[];
expectTypeOf<SyncHostFactory>().toExtend<ReleasedHostFactory>();
expectTypeOf<ReleasedHostFactory>().toExtend<SyncHostFactory>();
expectTypeOf<Parameters<AsyncHostFactory>>().toEqualTypeOf<Parameters<SyncHostFactory>>();
expectTypeOf<ReturnType<AsyncHostFactory>>().toEqualTypeOf<Promise<AnyAgentTool[]>>();
expectTypeOf<ReturnType<typeof createAurotroneCodingTools>>().toEqualTypeOf<AnyAgentTool[]>();
expectTypeOf<Parameters<typeof createAurotroneCodingToolsAsync>>().toEqualTypeOf<
  Parameters<typeof createAurotroneCodingTools>
>();
expectTypeOf<ReturnType<typeof createAurotroneCodingToolsAsync>>().toEqualTypeOf<
  Promise<AnyAgentTool[]>
>();
expectTypeOf<EmbeddedForegroundPromptContext["toolsAllow"]>().toEqualTypeOf<string[] | undefined>();
