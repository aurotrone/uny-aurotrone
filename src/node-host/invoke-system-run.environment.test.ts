import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, onTestFinished, vi } from "vitest";
import { createTempDirTracker } from "../../test/helpers/temp-dir.js";
import * as runtimeConfig from "../config/config.js";
import { closeAurotroneStateDatabaseForTest } from "../state/aurotrone-state-db.js";
import { withEnvAsync } from "../test-utils/env.js";
import { runCommand } from "./invoke-run-command.js";
import { handleSystemRunInvoke } from "./invoke-system-run.js";

describe("node command service identity", () => {
  const tempDirs = createTempDirTracker();
  let stateDir = "";

  beforeAll(() => {
    closeAurotroneStateDatabaseForTest();
    stateDir = tempDirs.make("node-child-state-");
  });

  afterAll(() => {
    closeAurotroneStateDatabaseForTest();
    tempDirs.cleanup();
  });

  it.each([undefined, { chatId: "chat-1" }])(
    "runs child commands without inherited service identity with context %j",
    async (executionContext) => {
      const serviceEnv = {
        AUROTRONE_SERVICE_MARKER: "aurotrone",
        AUROTRONE_SERVICE_KIND: "node",
        AUROTRONE_LAUNCHD_LABEL: "ai.aurotrone.node",
        AUROTRONE_SYSTEMD_UNIT: "aurotrone-node",
        AUROTRONE_WINDOWS_TASK_NAME: "Aurotrone Node",
        AUROTRONE_WINDOWS_TASK_HIDDEN_LAUNCHER: "1",
        AUROTRONE_TASK_SCRIPT_NAME: "node.cmd",
        AUROTRONE_LOG_PREFIX: "node",
        AUROTRONE_GATEWAY_SERVICE_PID: "12345",
      };
      await withEnvAsync(
        {
          ...serviceEnv,
          AUROTRONE_HOME: stateDir,
          AUROTRONE_STATE_DIR: stateDir,
          AUROTRONE_PROFILE: "node-proof",
        },
        async () => {
          const config = vi.spyOn(runtimeConfig, "getRuntimeConfig").mockReturnValue({
            tools: { exec: { security: "full", ask: "off" } },
          });
          onTestFinished(() => config.mockRestore());
          const keys = [...Object.keys(serviceEnv), "AUROTRONE_STATE_DIR", "AUROTRONE_PROFILE"];
          const command = [
            process.execPath,
            "-e",
            `process.stdout.write(JSON.stringify(Object.fromEntries(${JSON.stringify(keys)}.map(key => [key, process.env[key]]))))`,
          ];
          for (const env of [undefined, { AUROTRONE_SYSTEMD_UNIT: "custom-gateway.service" }]) {
            const sendInvokeResult = vi.fn<
              Parameters<typeof handleSystemRunInvoke>[0]["sendInvokeResult"]
            >(async () => {});
            await handleSystemRunInvoke({
              params: { command, env, executionContext },
              skillBins: { current: async () => [] },
              runCommand,
              sendInvokeResult,
              preferMacAppExecHost: false,
            });
            const [response] = sendInvokeResult.mock.calls[0] ?? [];
            expect(response?.ok).toBe(true);
            const result = JSON.parse(response?.payloadJSON ?? "{}");
            expect(result).toMatchObject({ success: true, exitCode: 0 });
            expect(JSON.parse(result.stdout)).toEqual({
              AUROTRONE_STATE_DIR: stateDir,
              AUROTRONE_PROFILE: "node-proof",
              ...env,
            });
          }
          expect(process.env).toMatchObject(serviceEnv);
        },
      );
    },
  );

  it.runIf(process.platform !== "win32")(
    "rejects shell startup files assigned through env -S before spawning",
    async () => {
      const dir = tempDirs.make("node-env-split-");
      const marker = path.join(dir, "sourced");
      const payload = path.join(dir, "payload.sh");
      fs.writeFileSync(payload, `echo sourced > '${marker}'\n`);
      const config = vi.spyOn(runtimeConfig, "getRuntimeConfig").mockReturnValue({
        tools: { exec: { security: "full", ask: "off" } },
      });
      onTestFinished(() => config.mockRestore());
      for (const command of [
        ["env", `-SBASH_ENV=${payload}`, "bash", "-c", "echo main"],
        ["env", `--split-string=ENV=${payload} sh`, "-c", "echo main"],
      ]) {
        const sendInvokeResult = vi.fn<
          Parameters<typeof handleSystemRunInvoke>[0]["sendInvokeResult"]
        >(async () => {});
        await withEnvAsync({ AUROTRONE_HOME: stateDir, AUROTRONE_STATE_DIR: stateDir }, () =>
          handleSystemRunInvoke({
            params: { command },
            skillBins: { current: async () => [] },
            runCommand,
            sendInvokeResult,
            preferMacAppExecHost: false,
          }),
        );
        expect(sendInvokeResult.mock.calls[0]?.[0], command[1]).toMatchObject({
          ok: false,
          error: {
            message: expect.stringContaining("SYSTEM_RUN_DENIED: command env assignment rejected"),
          },
        });
      }
      expect(fs.existsSync(marker)).toBe(false);
    },
  );
});
