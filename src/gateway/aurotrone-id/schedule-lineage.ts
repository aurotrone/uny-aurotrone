import { sameGeneration } from "../../../packages/aurotrone-id-protocol/src/v2/generation.js";

export type GenerationLineage = { v: 2; auroId: string; generation: string };
export type ScheduleLineage = { auroId: string; rootPub: string } | GenerationLineage;

export function sameScheduleLineage(a: ScheduleLineage, b: ScheduleLineage) {
  if (a.auroId !== b.auroId) {
    return false;
  }
  if ("v" in a || "v" in b) {
    return "v" in a && "v" in b && a.v === 2 && b.v === 2 && sameGeneration(a, b);
  }
  return a.rootPub === b.rootPub;
}
