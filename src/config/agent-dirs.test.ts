import path from "node:path";
import { describe, expect, it } from "vitest";
import { findDuplicateAgentDirs } from "./agent-dirs.js";
import type { AurotroneConfig } from "./types.js";

describe("findDuplicateAgentDirs", () => {
  it("finds duplicate explicit dirs in keyed agent entries", () => {
    const cfg: AurotroneConfig = {
      agents: {
        ownership: "explicit",
        entries: {
          alpha: { agentDir: "/srv/shared-agent" },
          beta: { agentDir: "/srv/shared-agent" },
        },
      },
    };

    expect(findDuplicateAgentDirs(cfg)).toEqual([
      { agentDir: "/srv/shared-agent", agentIds: ["alpha", "beta"] },
    ]);
  });

  it.each([
    {
      name: "AUROTRONE_HOME",
      env: { AUROTRONE_HOME: "/srv/aurotrone-home", HOME: "/home/other" },
      stateDir: "/srv/aurotrone-home/.aurotrone",
    },
    {
      name: "AUROTRONE_STATE_DIR",
      env: { AUROTRONE_STATE_DIR: "/srv/aurotrone-state", AUROTRONE_HOME: "/home/other" },
      stateDir: "/srv/aurotrone-state",
    },
    {
      name: "the supplied home resolver",
      env: {},
      stateDir: "/srv/fallback-home/.aurotrone",
    },
  ])("detects a configured directory colliding with $name", ({ env, stateDir }) => {
    const agentDir = path.resolve(stateDir, "agents", "alpha", "agent");
    const cfg: AurotroneConfig = {
      agents: { entries: { alpha: {}, beta: { agentDir } } },
    };

    expect(findDuplicateAgentDirs(cfg, { env, homedir: () => "/srv/fallback-home" })).toEqual([
      { agentDir, agentIds: ["alpha", "beta"] },
    ]);
  });
});
