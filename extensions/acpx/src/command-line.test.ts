import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { AGENT_ARGV_REGISTRY } from "acpx/agent-registry";
import { afterEach, expect, it, vi } from "vitest";
import { isAurotroneBridgeCommand, withNpmPackagePrefix } from "./command-line.js";

it.each([
  ["aurotrone acp", true],
  ["env AUROTRONE_HIDE_BANNER=1 aurotrone acp", true],
  [["node", "/opt/aurotrone/aurotrone.mjs", "acp"], true],
  ["aurotrone --profile work acp", true],
  ["aurotrone --profile=work acp", true],
  ["aurotrone --dev acp --session main", true],
  ["aurotrone --profile acp", false],
  ["aurotrone status", false],
  ["codex acp", false],
] as const)("recognizes the Aurotrone ACP bridge in %j", (command, expected) => {
  expect(isAurotroneBridgeCommand(typeof command === "string" ? command : [...command])).toBe(
    expected,
  );
});

afterEach(() => {
  vi.unstubAllEnvs();
});

it.each([
  ["npx -y pkg acp", ["npx", "--prefix=/state/acpx", "-y", "pkg", "acp"]],
  ["env A=1 npx pkg", ["env", "A=1", "npx", "--prefix=/state/acpx", "pkg"]],
  ["npm exec --yes pkg", ["npm", "--prefix=/state/acpx", "exec", "--yes", "pkg"]],
  [
    "npm --loglevel warn exec pkg",
    ["npm", "--prefix=/state/acpx", "--loglevel", "warn", "exec", "pkg"],
  ],
  [
    "node /state/acpx/codex-acp-wrapper.mjs --aurotrone-run-configured npx -y custom --aurotrone-acpx-lease-id l",
    [
      "node",
      "/state/acpx/codex-acp-wrapper.mjs",
      "--aurotrone-run-configured",
      "npx",
      "--prefix=/state/acpx",
      "-y",
      "custom",
      "--aurotrone-acpx-lease-id",
      "l",
    ],
  ],
  ["npx --prefix=/state/acpx pkg", "npx --prefix=/state/acpx pkg"],
  ["npm run exec", "npm run exec"],
  ["npm --silent run exec", "npm --silent run exec"],
  ["npm --prefix=/state/acpx run serve", "npm --prefix=/state/acpx run serve"],
  ["npm install pkg", "npm install pkg"],
  ["codex-acp --flag", "codex-acp --flag"],
])("resolves npm launches of %j from the Aurotrone prefix", (command, expected) => {
  expect(withNpmPackagePrefix(command, "/state/acpx")).toEqual(expected);
});

it("keeps a built-in default that acpx launches from the installed binary", () => {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), "aurotrone-acpx-bin-"));
  const opencode = [...(AGENT_ARGV_REGISTRY.opencode ?? [])];
  vi.stubEnv("PATH", path.join(bin, "missing"));
  const prefixed = withNpmPackagePrefix(opencode, "/state/acpx");
  expect(prefixed).toEqual(["npx", "--prefix=/state/acpx", ...opencode.slice(1)]);
  fs.writeFileSync(path.join(bin, "opencode"), "#!/bin/sh\n", { mode: 0o755 });
  vi.stubEnv("PATH", bin);
  expect(withNpmPackagePrefix(opencode, "/state/acpx")).toBe(opencode);
  expect(withNpmPackagePrefix(prefixed, "/state/acpx")).toEqual(opencode);
  expect(withNpmPackagePrefix(["env", "A=1", ...opencode], "/state/acpx")).toEqual([
    "env",
    "A=1",
    "npx",
    "--prefix=/state/acpx",
    ...opencode.slice(1),
  ]);
  fs.rmSync(bin, { recursive: true, force: true });
});
