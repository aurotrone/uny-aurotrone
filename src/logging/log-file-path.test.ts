import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { restoreTimersAndEnvs } from "../test-utils/mock-cleanup.js";
import { withTempDir } from "../test-utils/temp-dir.js";
import {
  isLegacyRollingLogFilePath,
  isSameRollingLogFileFamily,
  resolveConfiguredLogFilePath,
  resolveRollingLogFilePathForDate,
} from "./log-file-path.js";

const date = new Date(2026, 6, 22, 12, 0, 0);

describe("resolveConfiguredLogFilePath", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(date);
  });
  afterEach(restoreTimersAndEnvs);

  const resolveForProfile = (profile?: string) => {
    vi.stubEnv("AUROTRONE_PROFILE", profile);
    return resolveConfiguredLogFilePath();
  };

  it.each([
    [undefined, "aurotrone"],
    ["Default", "aurotrone"],
    ["dev", "aurotrone-dev"],
    ["QA_Profile", "aurotrone--1q-1a-0-1profile"],
  ])("uses the %s profile filename", async (profile, prefix) => {
    expect(path.basename(await resolveForProfile(profile))).toBe(`${prefix}-2026-07-22.log`);
  });

  it.each([
    ["qa-profile", "aurotrone-qa--profile-2026-07-22.log"],
    ["-1q-1a-0-1profile", undefined],
  ])("keeps QA_Profile distinct from %s", async (profile, expected) => {
    const other = await resolveForProfile(profile);
    expect(await resolveForProfile("QA_Profile")).not.toBe(other);
    if (expected) {
      expect(path.basename(other)).toBe(expected);
    }
  });

  it("bounds direct environment profiles that exceed the CLI length contract", async () => {
    const first = await resolveForProfile("A".repeat(80));
    const second = await resolveForProfile("B".repeat(80));

    expect(path.basename(first)).toMatch(/^aurotrone--3[a-f0-9]{64}-2026-07-22\.log$/u);
    expect(path.basename(first).length).toBeLessThanOrEqual(255);
    expect(first).not.toBe(second);
  });

  it("preserves an explicit logging.file override", async () => {
    vi.stubEnv("AUROTRONE_PROFILE", "dev");
    expect(
      await resolveConfiguredLogFilePath({ logging: { file: "/var/log/aurotrone/custom.log" } }),
    ).toBe("/var/log/aurotrone/custom.log");
  });

  it("isolates default logs with the state directory even without a named profile", async () => {
    await withTempDir("aurotrone-log-isolation-", async (root) => {
      vi.stubEnv("AUROTRONE_PROFILE", undefined);
      const files: string[] = [];
      for (const name of ["production", "test-harness"]) {
        const stateDir = path.join(root, name);
        vi.stubEnv("AUROTRONE_STATE_DIR", stateDir);
        const file = await resolveConfiguredLogFilePath();
        expect(file.startsWith(`${stateDir}${path.sep}`)).toBe(true);
        expect(await resolveConfiguredLogFilePath()).toBe(file);
        files.push(file);
      }
      expect(files[0]).not.toBe(files[1]);
    });
  });
});

it.each([
  ["aurotrone-dev-2026-07-22.log", "aurotrone-dev-2026-07-23.log"],
  ["aurotrone-YYYY-MM-DD.log", "aurotrone-2026-07-23.log"],
])("advances %s while preserving its family", (before, after) => {
  expect(
    resolveRollingLogFilePathForDate(`/tmp/aurotrone/${before}`, new Date(2026, 6, 23, 12)),
  ).toBe(`/tmp/aurotrone/${after}`);
});

it("keeps default and named profile fallback families separate", () => {
  expect(
    isSameRollingLogFileFamily("aurotrone-dev-2026-07-22.log", "aurotrone-dev-2026-07-21.log"),
  ).toBe(true);
  expect(isSameRollingLogFileFamily("aurotrone-dev-2026-07-22.log", "aurotrone-2026-07-22.log")).toBe(
    false,
  );
});

it("keeps legacy explicit dated paths rolling without broadening the override contract", () => {
  expect(isLegacyRollingLogFilePath("aurotrone-2026-07-22.log")).toBe(true);
  expect(isLegacyRollingLogFilePath("aurotrone-YYYY-MM-DD.log")).toBe(true);
  expect(isLegacyRollingLogFilePath("aurotrone-dev-2026-07-22.log")).toBe(false);
  expect(isLegacyRollingLogFilePath("aurotrone-configured.log")).toBe(false);
});
