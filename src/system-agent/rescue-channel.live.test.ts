import fs from "node:fs/promises";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { CommandContext } from "../auto-reply/reply/commands-types.js";
import type { AurotroneConfig } from "../config/types.aurotrone.js";
import { isTruthyEnvValue } from "../infra/env.js";
import { resetPluginStateStoreForTests } from "../plugin-state/plugin-state-store.js";
import { withTestDir } from "../test-helpers/temp-dir.js";
import { deleteTestEnvValue, setTestEnvValue } from "../test-utils/env.js";
import { listSystemAgentAuditEntriesForTests } from "./audit.test-support.js";
import { runSystemAgentRescueMessage } from "./rescue-message.js";

const originalStateDir = process.env.AUROTRONE_STATE_DIR;
const originalConfigPath = process.env.AUROTRONE_CONFIG_PATH;

const runLive =
  isTruthyEnvValue(process.env.AUROTRONE_LIVE_TEST) &&
  isTruthyEnvValue(process.env.AUROTRONE_LIVE_SYSTEM_AGENT_RESCUE_CHANNEL);
const describeLive = runLive ? describe : describe.skip;

function commandContext(channel = process.env.AUROTRONE_LIVE_SYSTEM_AGENT_CHANNEL ?? "whatsapp") {
  return {
    surface: channel,
    channel,
    channelId: channel,
    ownerList: ["user:owner"],
    senderIsOwner: true,
    isAuthorizedSender: true,
    senderId: "user:owner",
    rawBodyNormalized: "/aurotrone status",
    commandBodyNormalized: "/aurotrone status",
    from: "user:owner",
    to: "account:default",
  } satisfies CommandContext;
}

async function runRescue(params: {
  commandBody: string;
  cfg: AurotroneConfig;
  ctx?: CommandContext;
}) {
  const ctx = params.ctx ?? commandContext();
  return await runSystemAgentRescueMessage({
    cfg: params.cfg,
    command: { ...ctx, commandBodyNormalized: params.commandBody },
    commandBody: params.commandBody,
    isGroup: false,
  });
}

describeLive("Aurotrone live rescue channel smoke", () => {
  afterEach(() => {
    resetPluginStateStoreForTests();
    if (originalStateDir === undefined) {
      deleteTestEnvValue("AUROTRONE_STATE_DIR");
    } else {
      setTestEnvValue("AUROTRONE_STATE_DIR", originalStateDir);
    }
    if (originalConfigPath === undefined) {
      deleteTestEnvValue("AUROTRONE_CONFIG_PATH");
    } else {
      setTestEnvValue("AUROTRONE_CONFIG_PATH", originalConfigPath);
    }
  });

  it("handles /aurotrone status and a persistent approval roundtrip", async () => {
    await withTestDir({ prefix: "aurotrone-live-rescue-" }, async (tempDir) => {
      const configPath = path.join(tempDir, "aurotrone.json");
      setTestEnvValue("AUROTRONE_STATE_DIR", tempDir);
      setTestEnvValue("AUROTRONE_CONFIG_PATH", configPath);
      await fs.writeFile(
        configPath,
        JSON.stringify(
          {
            meta: { lastTouchedVersion: "live-test", lastTouchedAt: new Date(0).toISOString() },
            agents: { defaults: {} },
            tools: { exec: { mode: "full" } },
          },
          null,
          2,
        ),
      );

      const cfg: AurotroneConfig = {
        tools: { exec: { mode: "full" } },
      };

      await expect(runRescue({ commandBody: "/aurotrone status", cfg })).resolves.toContain(
        "[aurotrone] done: status.check",
      );
      await expect(
        runRescue({ commandBody: "/aurotrone set default model openai/gpt-5.5", cfg }),
      ).resolves.toContain("Reply /aurotrone yes to apply");
      await expect(runRescue({ commandBody: "/aurotrone yes", cfg })).resolves.toContain(
        "Default model: openai/gpt-5.5",
      );

      const config = JSON.parse(await fs.readFile(configPath, "utf8")) as AurotroneConfig;
      const defaultModel = config.agents?.defaults?.model;
      if (!defaultModel || typeof defaultModel !== "object") {
        throw new Error("expected default model object");
      }
      expect(defaultModel.primary).toBe("openai/gpt-5.5");
      expect(
        listSystemAgentAuditEntriesForTests().some(
          (entry) => entry.value.operation === "config.setDefaultModel",
        ),
      ).toBe(true);
    });
  });
});
