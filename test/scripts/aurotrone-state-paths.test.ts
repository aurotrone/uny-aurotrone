import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  resolveAurotroneConfigPath as resolveConfig,
  resolveAurotroneStateDir as resolveState,
} from "../../scripts/e2e/lib/aurotrone-state-paths.mjs";
import { withEnv } from "../../src/test-utils/env.js";

const home = path.join(path.sep, "tmp", "aurotrone-home");
const state = path.join(path.sep, "tmp", "aurotrone-state");
const rawState = `${state}/../raw `;
const rawConfig = " ./raw config.json ";

describe("Aurotrone E2E state paths", () => {
  it.each([
    ["returns raw state path bytes", resolveState, [home, undefined, rawState], rawState],
    ["preserves whitespace state overrides", resolveState, [home, undefined, " \t "], " \t "],
    [
      "falls back from an empty state override",
      resolveState,
      [home, undefined, ""],
      path.join(home, ".aurotrone"),
    ],
    [
      "returns a config override without resolving HOME",
      resolveConfig,
      [undefined, rawConfig, undefined],
      rawConfig,
    ],
    [
      "falls back from an empty config override via state",
      resolveConfig,
      [undefined, "", state],
      path.join(state, "aurotrone.json"),
    ],
  ])("%s", (_name, resolve, [HOME, AUROTRONE_CONFIG_PATH, AUROTRONE_STATE_DIR], expected) => {
    withEnv({ HOME, AUROTRONE_CONFIG_PATH, AUROTRONE_STATE_DIR }, () =>
      expect(resolve()).toBe(expected),
    );
  });
});
