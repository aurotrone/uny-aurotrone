import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createDeferred } from "../../test/helpers/promise.js";
import { useAutoCleanupTempDirTracker } from "../../test/helpers/temp-dir.js";
import { clearRuntimeConfigSnapshot } from "../config/config.js";
import { clearSessionStoreCacheForTest } from "../config/sessions/store-writer-state.js";
import { extractFirstTextBlock } from "../shared/chat-message-content.js";
import * as stateReads from "../state/aurotrone-state-db-readonly.js";
import { captureEnv, setTestEnvValue } from "../test-utils/env.js";
import { disconnectGatewayClient, startGatewayWithClient } from "./test-helpers.e2e.js";

const ENV_KEYS = [
  "HOME",
  "AUROTRONE_STATE_DIR",
  "AUROTRONE_CONFIG_PATH",
  "AUROTRONE_SKIP_CHANNELS",
  "AUROTRONE_SKIP_GMAIL_WATCHER",
  "AUROTRONE_SKIP_CRON",
  "AUROTRONE_SKIP_CANVAS_HOST",
  "AUROTRONE_SKIP_BROWSER_CONTROL_SERVER",
  "AUROTRONE_SKIP_PROVIDERS",
  "AUROTRONE_BUNDLED_PLUGINS_DIR",
  "AUROTRONE_TEST_TRUST_BUNDLED_PLUGINS_DIR",
] as const;

type ChatFinalPayload = {
  runId?: string;
  state?: string;
  message?: unknown;
};

const tempDirs = useAutoCleanupTempDirTracker(afterEach);

describe("Gateway allowlist command", () => {
  it("surfaces a pairing-store read failure through chat.send", { timeout: 90_000 }, async () => {
    const envSnapshot = captureEnv([...ENV_KEYS]);
    const originalRead = stateReads.executeExistingAurotroneStateRead;
    const read = vi.spyOn(stateReads, "executeExistingAurotroneStateRead");
    let faultArmed = false;
    let faultObserved = false;
    let gateway: Awaited<ReturnType<typeof startGatewayWithClient>> | undefined;
    let finalTimeout: ReturnType<typeof setTimeout> | undefined;

    try {
      const home = tempDirs.make("aurotrone-allowlist-gateway-");
      const stateDir = path.join(home, ".aurotrone");
      const configPath = path.join(stateDir, "aurotrone.json");
      const workspaceDir = path.join(home, "workspace");
      await Promise.all([
        fs.mkdir(stateDir, { recursive: true }),
        fs.mkdir(workspaceDir, { recursive: true }),
      ]);
      for (const [key, value] of Object.entries({
        HOME: home,
        AUROTRONE_STATE_DIR: stateDir,
        AUROTRONE_CONFIG_PATH: configPath,
        AUROTRONE_SKIP_CHANNELS: "1",
        AUROTRONE_SKIP_GMAIL_WATCHER: "1",
        AUROTRONE_SKIP_CRON: "1",
        AUROTRONE_SKIP_CANVAS_HOST: "1",
        AUROTRONE_SKIP_BROWSER_CONTROL_SERVER: "1",
        AUROTRONE_SKIP_PROVIDERS: "1",
        AUROTRONE_BUNDLED_PLUGINS_DIR: path.join(process.cwd(), "extensions"),
        AUROTRONE_TEST_TRUST_BUNDLED_PLUGINS_DIR: "1",
      })) {
        setTestEnvValue(key, value);
      }

      const runId = randomUUID();
      const { promise: final, resolve: resolveFinal } = createDeferred<ChatFinalPayload>();
      gateway = await startGatewayWithClient({
        cfg: {
          agents: {
            defaults: { workspace: workspaceDir, skipBootstrap: true },
            entries: { main: {} },
          },
          channels: {
            telegram: {
              enabled: true,
              botToken: "test-token",
              dmPolicy: "allowlist",
              allowFrom: ["123"],
            },
          },
          commands: { text: true },
          gateway: { auth: { mode: "token", token: "allowlist-gateway-token" } },
          plugins: {
            enabled: true,
            allow: ["telegram"],
            entries: { telegram: { enabled: true } },
          },
        },
        configPath,
        token: "allowlist-gateway-token",
        clientDisplayName: "allowlist-store-read-failure",
        onEvent: (event) => {
          if (event.event !== "chat" || !event.payload || typeof event.payload !== "object") {
            return;
          }
          const payload = event.payload as ChatFinalPayload;
          if (payload.runId === runId && payload.state === "final") {
            resolveFinal?.(payload);
          }
        },
      });

      read.mockImplementation(async (...args) => {
        const request = args[1];
        if (
          faultArmed &&
          request.type === "pairing.allowFrom" &&
          request.input.channel === "telegram"
        ) {
          faultArmed = false;
          faultObserved = true;
          throw new Error("injected pairing-store read failure");
        }
        return originalRead(...args);
      });
      faultArmed = true;

      await gateway.client.request("chat.send", {
        sessionKey: "agent:main:main",
        message: "/allowlist list dm channel=telegram",
        deliver: false,
        idempotencyKey: runId,
      });
      const timeout = new Promise<never>((_resolve, reject) => {
        finalTimeout = setTimeout(
          () => reject(new Error("timed out waiting for allowlist command reply")),
          30_000,
        );
      });
      const payload = await Promise.race([final, timeout]);

      expect(faultObserved).toBe(true);
      expect(extractFirstTextBlock(payload.message)).toContain(
        "Paired allowFrom (store): unavailable (read failed). Retry this command; if it still fails, run aurotrone doctor.",
      );
    } finally {
      if (finalTimeout) {
        clearTimeout(finalTimeout);
      }
      read.mockRestore();
      if (gateway) {
        await disconnectGatewayClient(gateway.client).catch(() => undefined);
        await gateway.server.close().catch(() => undefined);
      }
      envSnapshot.restore();
      clearRuntimeConfigSnapshot();
      clearSessionStoreCacheForTest();
    }
  });
});
