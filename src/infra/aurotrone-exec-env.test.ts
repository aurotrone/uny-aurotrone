import { describe, expect, it } from "vitest";
import { deleteTestEnvValue, setTestEnvValue } from "../test-utils/env.js";
import {
  ensureAurotroneExecMarkerOnProcess,
  markAurotroneExecEnv,
  AUROTRONE_CLI_ENV_VAR,
} from "./aurotrone-exec-env.js";

const AUROTRONE_CLI_ENV_VALUE = "1";

describe("markAurotroneExecEnv", () => {
  it("returns a cloned env object with the exec marker set", () => {
    const env = { PATH: "/usr/bin", AUROTRONE_CLI: "0" };
    const marked = markAurotroneExecEnv(env);

    expect(marked).toEqual({
      PATH: "/usr/bin",
      AUROTRONE_CLI: AUROTRONE_CLI_ENV_VALUE,
    });
    expect(marked).not.toBe(env);
    expect(env.AUROTRONE_CLI).toBe("0");
  });
});

describe("ensureAurotroneExecMarkerOnProcess", () => {
  it("overwrites an existing marker on the provided process env", () => {
    const env = { PATH: "/usr/bin", [AUROTRONE_CLI_ENV_VAR]: "0" };
    expect(ensureAurotroneExecMarkerOnProcess(env)).toBe(env);
    expect(env[AUROTRONE_CLI_ENV_VAR]).toBe(AUROTRONE_CLI_ENV_VALUE);
  });

  it("defaults to mutating process.env when no env object is provided", () => {
    const previous = process.env[AUROTRONE_CLI_ENV_VAR];
    deleteTestEnvValue(AUROTRONE_CLI_ENV_VAR);

    try {
      expect(ensureAurotroneExecMarkerOnProcess()).toBe(process.env);
      expect(process.env[AUROTRONE_CLI_ENV_VAR]).toBe(AUROTRONE_CLI_ENV_VALUE);
    } finally {
      if (previous === undefined) {
        deleteTestEnvValue(AUROTRONE_CLI_ENV_VAR);
      } else {
        setTestEnvValue(AUROTRONE_CLI_ENV_VAR, previous);
      }
    }
  });
});
