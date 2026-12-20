import type {
  EmbeddedRunAttemptParamsV2,
  resolveSandboxContext,
} from "aurotrone/plugin-sdk/agent-harness-runtime";
import { runWithCronCreatorAuthorityCapabilityResolver } from "aurotrone/plugin-sdk/codex-mcp-projection";
import { isCodexPairedNodeRemoteExecPlacementSandbox } from "./config.js";

type AurotroneCodingToolsOptions = NonNullable<
  Parameters<
    (typeof import("aurotrone/plugin-sdk/agent-harness"))["createAurotroneCodingToolsAsync"]
  >[0]
>;
type AurotroneSandboxContext = Awaited<ReturnType<typeof resolveSandboxContext>>;

export function createCodexHostToolSurface(
  params: Pick<
    EmbeddedRunAttemptParamsV2,
    "hostCapabilities" | "cronCreatorAuthorityCapability" | "runId"
  >,
  options: AurotroneCodingToolsOptions,
  bindingOptions: Readonly<{ cwd: string; nativeLocalExecution?: true }>,
  resolveCronCreatorToolAuthority?: Parameters<
    typeof runWithCronCreatorAuthorityCapabilityResolver
  >[0]["resolve"],
) {
  const construct = () => {
    const createToolSurfaceAsync = params.hostCapabilities.createToolSurfaceAsync;
    if (!createToolSurfaceAsync) {
      throw new Error("Codex tool construction requires a current host capability");
    }
    return createToolSurfaceAsync(options, bindingOptions);
  };
  return resolveCronCreatorToolAuthority
    ? runWithCronCreatorAuthorityCapabilityResolver({
        capability: params.cronCreatorAuthorityCapability,
        runId: params.runId,
        resolve: resolveCronCreatorToolAuthority,
        run: construct,
      })
    : construct();
}

export function resolveCodexToolConstructionPlan(
  sandbox: AurotroneSandboxContext | undefined,
  nativeToolSurfaceEnabled: boolean | undefined,
  requireWorkspaceOnly: boolean | undefined,
): AurotroneCodingToolsOptions["toolConstructionPlan"] {
  const nodeExecution =
    isCodexPairedNodeRemoteExecPlacementSandbox(sandbox) && sandbox?.backendId === "node";
  if (!nodeExecution && !requireWorkspaceOnly) {
    return undefined;
  }
  if (nodeExecution && !nativeToolSurfaceEnabled) {
    throw new Error(
      "Codex node execution requires its native exec-server tool surface; adjust the session tool policy and start a fresh attempt.",
    );
  }
  return {
    includeBaseCodingTools: !nodeExecution,
    includeShellTools: false,
    includeChannelTools: true,
    includeAurotroneTools: true,
    includePluginTools: true,
  };
}
