import { describe, expect, it } from "vitest";
import { createSkill } from "../pages/skills/view.test-support.ts";
import { groupSkills } from "./skills-grouping.ts";

describe("groupSkills", () => {
  it("keeps canonical source order, bundled precedence and original member multiplicity", () => {
    const other = createSkill({ source: "unknown" });
    const extra = createSkill({ source: "aurotrone-extra" });
    const installed = createSkill({ source: "aurotrone-managed" });
    const bundled = createSkill({ source: "aurotrone-bundled" });
    const custodian = createSkill({ source: "aurotrone-custodian", bundled: true });
    const conflicting = createSkill({ source: "aurotrone-workspace", bundled: true });
    const unknownBundled = createSkill({ source: "unknown", bundled: true });
    const learned = createSkill({ source: "aurotrone-workshop" });
    const workspace = createSkill({ source: "aurotrone-workspace" });
    const skills = [
      other,
      extra,
      installed,
      bundled,
      custodian,
      conflicting,
      unknownBundled,
      learned,
      workspace,
      other,
    ];

    const groups = groupSkills(skills);

    expect(groups.map((group) => group.id)).toEqual([
      "workspace",
      "learned",
      "built-in",
      "installed",
      "extra",
      "other",
    ]);
    const expected = [
      [workspace],
      [learned],
      [bundled, custodian, conflicting, unknownBundled],
      [installed],
      [extra],
      [other, other],
    ];
    groups.forEach((group, index) => {
      expect(group.skills).toHaveLength(expected[index]!.length);
      group.skills.forEach((skill, member) => expect(skill).toBe(expected[index]![member]));
    });
  });
});
