import path from "node:path";
import type { AurotroneConfig } from "aurotrone/plugin-sdk/config-contracts";
import { resolveSkillsRoot } from "aurotrone/plugin-sdk/skill-authoring-runtime";

export function resolveWorkshopSkillsDir(config: AurotroneConfig, agentId: string): string {
  return resolveSkillsRoot({ config, agentId });
}

export const WORKSHOP_DRAFTS_DIR = ".drafts";

export function resolveWorkshopDraftsDir(config: AurotroneConfig, agentId: string): string {
  return path.join(resolveWorkshopSkillsDir(config, agentId), WORKSHOP_DRAFTS_DIR);
}
