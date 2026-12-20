import type { SkillStatusEntry } from "../api/types.ts";
import { t } from "../i18n/index.ts";
import { registerSkillLibraryEnglish } from "../i18n/locales/en-skill-library.ts";

registerSkillLibraryEnglish();

export type SkillGroup = {
  id: string;
  label: string;
  skills: SkillStatusEntry[];
};

const SKILL_SOURCE_GROUPS: Array<{ id: string; labelKey: string; sources: string[] }> = [
  { id: "workspace", labelKey: "skillGroups.workspace", sources: ["aurotrone-workspace"] },
  { id: "learned", labelKey: "skillGroups.learned", sources: ["aurotrone-workshop"] },
  { id: "built-in", labelKey: "skillGroups.builtIn", sources: ["aurotrone-bundled"] },
  { id: "installed", labelKey: "skillGroups.installed", sources: ["aurotrone-managed"] },
  { id: "extra", labelKey: "skillGroups.extra", sources: ["aurotrone-extra"] },
];

export function groupSkills(skills: SkillStatusEntry[]): SkillGroup[] {
  const groups = SKILL_SOURCE_GROUPS.map(({ id, labelKey }) => ({ id, label: t(labelKey) }));
  const other = { id: "other", label: t("skillGroups.other") };
  const grouped = Map.groupBy(skills, (skill) =>
    skill.bundled
      ? "built-in"
      : (SKILL_SOURCE_GROUPS.find(({ sources }) => sources.includes(skill.source))?.id ?? "other"),
  );
  return [...groups, other]
    .map(({ id, label }) => ({ id, label, skills: grouped.get(id) ?? [] }))
    .filter((group) => group.skills.length > 0);
}
