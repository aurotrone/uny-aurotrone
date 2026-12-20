import { lstat } from "node:fs/promises";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createQaGatewaySetupHarness } from "./gateway-child-setup.test-support.js";

const setup = createQaGatewaySetupHarness();
afterEach(() => setup.cleanup());

describe("QA child service identity", () => {
  it.skipIf(process.platform === "win32")("creates private state, home and XDG roots", async () => {
    const { tempRoot } = await setup.prepare();
    for (const name of ["state", "home", "xdg-config", "xdg-data", "xdg-cache"]) {
      expect((await lstat(path.join(tempRoot, name))).mode & 0o777, name).toBe(0o700);
    }
  });

  it("keeps cron suppression under the child's runtime controls", async () => {
    expect(
      (await setup.prepare({}, { AUROTRONE_SKIP_CRON: "1" })).env.AUROTRONE_SKIP_CRON,
    ).toBeUndefined();
    expect(
      (
        await setup.prepare(
          {
            runtimeEnvPatch: { AUROTRONE_SKIP_CRON: "1" },
          },
          { AUROTRONE_SKIP_CRON: "1" },
        )
      ).env.AUROTRONE_SKIP_CRON,
    ).toBe("1");
  });

  it.each(["parent", "runtime patch"])(
    "keeps %s supervision out of QA-owned children",
    async (source) => {
      const supervisorEnv = {
        AUROTRONE_SUPERVISOR_MODE: "external",
        AUROTRONE_LAUNCHD_LABEL: "ai.aurotrone.gateway",
        LAUNCH_JOB_LABEL: "ai.aurotrone.gateway",
        LAUNCH_JOB_NAME: "ai.aurotrone.gateway",
        XPC_SERVICE_NAME: "ai.aurotrone.gateway",
        AUROTRONE_SYSTEMD_UNIT: "aurotrone-gateway.service",
        INVOCATION_ID: "synthetic-parent-invocation",
        SYSTEMD_EXEC_PID: "1234",
        JOURNAL_STREAM: "8:1234",
        AUROTRONE_WINDOWS_TASK_NAME: "Aurotrone Gateway",
        AUROTRONE_SERVICE_MARKER: "aurotrone",
        AUROTRONE_SERVICE_KIND: "gateway",
      };
      const child = await setup.prepare(
        {
          runtimeEnvPatch:
            source === "runtime patch"
              ? { ...supervisorEnv, AUROTRONE_PROFILE: "operator" }
              : undefined,
        },
        source === "parent" ? { ...supervisorEnv, AUROTRONE_PROFILE: "operator" } : {},
      );
      const { env } = child;

      for (const key of Object.keys(supervisorEnv)) {
        expect(env[key], key).toBeUndefined();
      }
      expect(env.AUROTRONE_NO_RESPAWN).toBe("1");
      expect(env.AUROTRONE_GATEWAY_HOST_LIFELINE).toBe("stdin");
      expect(env.AUROTRONE_PROFILE).toMatch(/^[a-z0-9][a-z0-9_-]{0,63}$/u);
      expect(env.AUROTRONE_PROFILE).not.toBe("operator");
      expect(env.AUROTRONE_PROFILE).not.toBe("default");
      expect(env.AUROTRONE_PROFILE).toBe((await child.prepareAttempt()).env.AUROTRONE_PROFILE);
      expect(env.AUROTRONE_PROFILE).not.toBe((await setup.prepare()).env.AUROTRONE_PROFILE);
      expect(env.AUROTRONE_STATE_DIR).toBe(child.stateDir);
      expect(env.AUROTRONE_CONFIG_PATH).toBe(child.configPath);
    },
  );
});
