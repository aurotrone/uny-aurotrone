import "../test-utils/prepare-compiled-subprocesses.js";
import path from "node:path";
import { withTempHome } from "aurotrone/plugin-sdk/test-env";
import { describe, expect, it } from "vitest";
import { materializeRuntimeConfig } from "./materialize.js";

describe("materializeRuntimeConfig path normalization", () => {
  it("expands tilde for path-ish keys only", async () => {
    await withTempHome(async (home) => {
      const cfg = materializeRuntimeConfig({
        worktreeRoot: "~/worktrees",
        tools: { exec: { pathPrepend: ["~/bin"] } },
        plugins: { load: { paths: ["~/plugins/a"] } },
        logging: { file: "~/.aurotrone/logs/aurotrone.log" },
        hooks: {
          path: "~/.aurotrone/hooks.json5",
          transformsDir: "~/hooks-xform",
        },
        channels: {
          telegram: {
            accounts: {
              personal: {
                tokenFile: "~/.aurotrone/telegram.token",
              },
            },
          },
          whatsapp: {
            accounts: {
              personal: {
                authDir: "~/.aurotrone/credentials/wa-personal",
              },
            },
          },
          imessage: {
            accounts: { personal: { dbPath: "~/Library/Messages/chat.db" } },
          },
        },
        agents: {
          defaults: { workspace: "~/ws-default" },
          entries: {
            main: {
              workspace: "~/ws-agent",
              agentDir: "~/.aurotrone/agents/main",
              identity: {
                name: "~not-a-path",
              },
              sandbox: { workspaceRoot: "~/sandbox-root" },
            },
          },
        },
      });

      expect(cfg.worktreeRoot).toBe(path.join(home, "worktrees"));
      expect(cfg.plugins?.load?.paths?.[0]).toBe(path.join(home, "plugins", "a"));
      expect(cfg.logging?.file).toBe(path.join(home, ".aurotrone", "logs", "aurotrone.log"));
      expect(cfg.hooks?.path).toBe(path.join(home, ".aurotrone", "hooks.json5"));
      expect(cfg.hooks?.transformsDir).toBe(path.join(home, "hooks-xform"));
      expect(cfg.tools?.exec?.pathPrepend?.[0]).toBe(path.join(home, "bin"));
      expect(cfg.channels?.telegram?.accounts?.personal?.tokenFile).toBe(
        path.join(home, ".aurotrone", "telegram.token"),
      );
      expect(cfg.channels?.whatsapp?.accounts?.personal?.authDir).toBe(
        path.join(home, ".aurotrone", "credentials", "wa-personal"),
      );
      expect(cfg.channels?.imessage?.accounts?.personal?.dbPath).toBe(
        path.join(home, "Library", "Messages", "chat.db"),
      );
      expect(cfg.agents?.defaults?.workspace).toBe(path.join(home, "ws-default"));
      expect(cfg.agents?.entries?.main?.workspace).toBe(path.join(home, "ws-agent"));
      expect(cfg.agents?.entries?.main?.agentDir).toBe(
        path.join(home, ".aurotrone", "agents", "main"),
      );
      expect(cfg.agents?.entries?.main?.sandbox?.workspaceRoot).toBe(
        path.join(home, "sandbox-root"),
      );

      expect(cfg.agents?.entries?.main?.identity?.name).toBe("~not-a-path");
    });
  });
});
