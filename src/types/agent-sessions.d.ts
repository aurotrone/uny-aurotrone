export type AurotroneAgentSessionSkillSourceAugmentation = never;

declare module "aurotrone/plugin-sdk/agent-sessions" {
  interface Skill {
    source: string;
  }
}
