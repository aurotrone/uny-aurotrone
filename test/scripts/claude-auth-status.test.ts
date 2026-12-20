import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { createScriptTestHarness, writeNodeBackedJq } from "./test-helpers.ts";

const SCRIPT = "scripts/claude-auth-status.sh";

describe("claude-auth-status.sh", () => {
  const harness = createScriptTestHarness();

  it("prints expiry timestamps on macOS without GNU date", () => {
    const root = harness.createTempDir("aurotrone-claude-auth-status-");
    const bin = path.join(root, "bin");
    mkdirSync(bin, { recursive: true });
    const aurotrone = path.join(bin, "aurotrone");
    const futureMs = String(Date.now() + 2 * 60 * 60 * 1000);
    writeNodeBackedJq(bin);

    writeFileSync(
      aurotrone,
      [
        "#!/usr/bin/env bash",
        "set -euo pipefail",
        'if [ "$*" = "models status --json" ]; then',
        "cat <<'JSON'",
        JSON.stringify({
          auth: {
            oauth: {
              profiles: [
                {
                  provider: "anthropic",
                  type: "oauth",
                  profileId: "anthropic:test",
                  expiresAt: Number(futureMs),
                },
              ],
            },
            providers: [{ provider: "anthropic", profiles: { apiKey: 0 } }],
          },
        }),
        "JSON",
        "else",
        "exit 2",
        "fi",
        "",
      ].join("\n"),
    );
    chmodSync(aurotrone, 0o755);

    const result = spawnSync("bash", [SCRIPT, "full"], {
      cwd: process.cwd(),
      encoding: "utf8",
      env: {
        ...process.env,
        HOME: root,
        PATH: `${bin}:${process.env.PATH ?? ""}`,
      },
    });

    expect(result.status).toBe(0);
    expect(result.stderr).not.toContain("date:");
    expect(result.stdout).toContain("Claude Code Auth Status");
    expect(result.stdout.match(/Expires:/g)).toHaveLength(2);
  });

  it
    .skipIf(spawnSync("jq", ["--version"]).status !== 0)
    .each(["anthropic:work", "anthropic:default"])(
    "reports the expiry of %s in fallback JSON",
    (profileId) => {
      const root = harness.createTempDir("aurotrone-auth-json-");
      const bin = path.join(root, "bin");
      const auth = path.join(root, ".aurotrone/agents/main/agent");
      mkdirSync(bin, { recursive: true });
      mkdirSync(auth, { recursive: true });
      const aurotrone = path.join(bin, "aurotrone");
      writeFileSync(aurotrone, "#!/bin/sh\nexit 1\n");
      chmodSync(aurotrone, 0o755);
      const expires = Date.now() + 2 * 60 * 60 * 1000;
      writeFileSync(
        path.join(auth, "auth-profiles.json"),
        JSON.stringify({ profiles: { [profileId]: { provider: "anthropic", expires } } }),
      );
      const result = spawnSync("bash", [SCRIPT, "json"], {
        cwd: process.cwd(),
        encoding: "utf8",
        env: { ...process.env, HOME: root, PATH: `${bin}:${process.env.PATH ?? ""}` },
      });
      expect(result.status).toBe(0);
      expect(JSON.parse(result.stdout).aurotrone).toEqual({
        status: expect.stringMatching(/^OK:/),
        expires_at_ms: expires,
      });
    },
  );
});
