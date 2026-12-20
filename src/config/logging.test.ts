import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { withTempDirSync } from "../test-helpers/temp-dir.js";

let formatConfigFilePath: typeof import("./logging.js").formatConfigFilePath;
let formatConfigUpdatedMessage: typeof import("./logging.js").formatConfigUpdatedMessage;
let logConfigUpdated: typeof import("./logging.js").logConfigUpdated;

beforeAll(async () => {
  ({ formatConfigFilePath, formatConfigUpdatedMessage, logConfigUpdated } =
    await import("./logging.js"));
});

beforeEach(() => {
  vi.stubEnv("AUROTRONE_CONFIG_PATH", "/tmp/aurotrone-dev/aurotrone.json");
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("config logging", () => {
  it("formats the live config path when no explicit path is provided", () => {
    expect(formatConfigFilePath()).toBe("/tmp/aurotrone-dev/aurotrone.json");
    vi.stubEnv("AUROTRONE_CONFIG_PATH", "/tmp/aurotrone-next/aurotrone.json");
    expect(formatConfigFilePath()).toBe("/tmp/aurotrone-next/aurotrone.json");
  });

  it("logs the live config path when no explicit path is provided", () => {
    const runtime = { log: vi.fn(), error: vi.fn(), exit: vi.fn() };
    logConfigUpdated(runtime);
    expect(runtime.log).toHaveBeenCalledWith("Updated config: /tmp/aurotrone-dev/aurotrone.json");
    vi.stubEnv("AUROTRONE_CONFIG_PATH", "/tmp/aurotrone-next/aurotrone.json");
    logConfigUpdated(runtime);
    expect(runtime.log).toHaveBeenLastCalledWith(
      "Updated config: /tmp/aurotrone-next/aurotrone.json",
    );
  });

  it("formats backup as an indented detail when present", () => {
    withTempDirSync({ prefix: "aurotrone-config-log-" }, (dir) => {
      const configPath = path.join(dir, "aurotrone.json");
      const backupPath = `${configPath}.bak`;
      fs.writeFileSync(backupPath, "{}", "utf8");

      expect(
        formatConfigUpdatedMessage(configPath, {
          backupPath,
        }),
      ).toBe(`Updated config: ${configPath}\n  Backup: ${backupPath}`);
    });
  });
});
