import { expect, it } from "vitest";
import {
  agentHarnessBuildsAurotroneTools,
  agentHarnessExposesAurotroneTools,
} from "./tool-surface.js";

it.each([
  { harness: "aurotrone", builds: false, exposes: true },
  { harness: "codex", builds: true, exposes: true },
  { harness: "copilot", builds: true, exposes: true },
  { harness: "custom", builds: false, exposes: false },
])("identifies the $harness tool surface", ({ harness, builds, exposes }) => {
  expect(agentHarnessBuildsAurotroneTools(harness)).toBe(builds);
  expect(agentHarnessExposesAurotroneTools(harness)).toBe(exposes);
});
