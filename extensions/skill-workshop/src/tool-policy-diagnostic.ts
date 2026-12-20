import type { AurotroneConfig } from "aurotrone/plugin-sdk/config-contracts";
import type { PluginRuntime } from "aurotrone/plugin-sdk/runtime-store";
import { resolveSkillWorkshopToolConstructionBlock } from "./tool-availability.js";

const SKILL_WORKSHOP_TOOL_NAME = "skill_workshop";

export type ExplainToolAvailability = (
  params: Parameters<PluginRuntime["agent"]["explainToolAvailability"]>[0] & {
    config: AurotroneConfig;
  },
) => ReturnType<PluginRuntime["agent"]["explainToolAvailability"]>;

type SkillWorkshopToolPolicyDiagnostic = {
  agentId: string;
  source: string;
  detail: string;
  fix: string;
  severity: "info" | "warning";
};

function explainSkillWorkshopAvailability(
  explainToolAvailability: ExplainToolAvailability,
  config: AurotroneConfig,
  agentId?: string,
) {
  return explainToolAvailability({
    config,
    ...(agentId ? { agentId } : {}),
    toolNames: [SKILL_WORKSHOP_TOOL_NAME],
  });
}

export async function isSkillWorkshopDeniedForAgent(
  explainToolAvailability: ExplainToolAvailability,
  config: AurotroneConfig,
  agentId: string,
): Promise<boolean> {
  const [tool] = (await explainSkillWorkshopAvailability(explainToolAvailability, config, agentId))
    .tools;
  return tool?.available === false && tool.block.stage === "deny";
}

export async function detectSkillWorkshopToolPolicyDiagnostic(params: {
  explainToolAvailability: ExplainToolAvailability;
  config: AurotroneConfig;
  workshopEnabled: boolean;
  agentId?: string;
}): Promise<SkillWorkshopToolPolicyDiagnostic | null> {
  if (!params.workshopEnabled) {
    return null;
  }
  const report = await explainSkillWorkshopAvailability(
    params.explainToolAvailability,
    params.config,
    params.agentId,
  );
  const [tool] = report.tools;
  const block = tool?.available === false ? tool.block : undefined;
  if (block?.stage === "deny") {
    return null;
  }
  const { agentId, sandbox } = report;
  const constructionBlock = resolveSkillWorkshopToolConstructionBlock({
    sandboxed: sandbox.mode !== "off",
  });
  if (constructionBlock) {
    const detail = `${sandbox.source}: ${JSON.stringify(sandbox.mode)}. ${sandbox.mode === "non-main" ? "In non-main sessions, " : ""}${constructionBlock.detail}`;
    return {
      agentId,
      source: sandbox.source,
      detail: block ? `${detail} ${block.detail}` : detail,
      fix: block
        ? "Review the tool policy for unsandboxed sessions, or use the aurotrone skills workshop CLI."
        : constructionBlock.fix,
      severity: block ? "warning" : "info",
    };
  }
  if (!block) {
    return null;
  }
  const { source = block.stage, detail, fix } = block;
  return { agentId, source, detail, fix, severity: "warning" };
}
