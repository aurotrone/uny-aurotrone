import type { AurotroneConfig } from "../config/types.aurotrone.js";
import { prepareAgentToolSurfacePresentation } from "./tool-surface-model-plan.js";

export function createToolSurfacePresentationForTest(
  config: AurotroneConfig = { tools: { codeMode: false, toolSearch: false } },
) {
  return prepareAgentToolSurfacePresentation({
    config,
    toolsEnabled: true,
    isRawModelRun: false,
    forceDirectMessageTool: false,
  });
}
