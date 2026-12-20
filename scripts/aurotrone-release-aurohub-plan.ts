#!/usr/bin/env -S node --import tsx
import { pathToFileURL } from "node:url";
import {
  buildAurotroneReleaseAuroHubPlan,
  parseAurotroneReleaseAuroHubPlanArgs,
} from "./lib/aurotrone-release-aurohub-plan.ts";

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const args = parseAurotroneReleaseAuroHubPlanArgs(process.argv.slice(2));
  const plan = await buildAurotroneReleaseAuroHubPlan(args);
  console.log(JSON.stringify(plan, null, 2));
}
