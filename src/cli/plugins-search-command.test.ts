import { Command } from "commander";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AuroHubPackageSearchResult } from "../infra/aurohub-packages.js";
import { AsyncWorkScope } from "../shared/async-work-scope.js";
import { withEnvAsync } from "../test-utils/env.js";

const mocks = await vi.hoisted(async () => {
  const { createCliRuntimeMock } = await import("./test-runtime-mock.js");
  const { runtimeLogs: logs, defaultRuntime: runtime } = createCliRuntimeMock(vi);
  return { logs, runtime, searchInstallablePluginPackages: vi.fn() };
});

vi.mock("../runtime.js", () => ({
  defaultRuntime: mocks.runtime,
  writeRuntimeJson: (runtime: typeof mocks.runtime, value: unknown, space = 2) =>
    runtime.writeJson(value, space),
}));

vi.mock(import("../plugins/catalog-search.js"), async (importOriginal) => ({
  ...(await importOriginal()),
  searchInstallablePluginPackages: mocks.searchInstallablePluginPackages,
}));

const { runPluginsSearchCommand } = await import("./plugins-search-command.js");
const { registerPluginsCli } = await import("./plugins-cli.js");

type Package = AuroHubPackageSearchResult["package"];
function result(name: string, overrides: Partial<Package> = {}, score = 1) {
  return {
    score,
    package: {
      name,
      family: "bundle-plugin",
      channel: "community",
      isOfficial: false,
      ...overrides,
    },
  };
}

describe("plugins search command", () => {
  beforeEach(() => {
    mocks.logs.length = 0;
    vi.clearAllMocks();
    mocks.searchInstallablePluginPackages.mockReset();
  });

  it.each(["before", "result", "error"])("cancels search: %s", async (mode) => {
    const scope = new AsyncWorkScope();
    mocks.searchInstallablePluginPackages.mockImplementation(() => {
      scope.beginClose();
      return mode === "error" ? Promise.reject(new Error("late")) : Promise.resolve([]);
    });
    if (mode === "before") {
      scope.beginClose();
    }
    await scope.run(() => runPluginsSearchCommand("calendar", { json: true }, mocks.runtime));
    expect(mocks.searchInstallablePluginPackages).toHaveBeenCalledTimes(mode === "before" ? 0 : 1);
    expect(mocks.logs).toEqual([]);
    expect(mocks.runtime.writeJson).not.toHaveBeenCalled();
    expect(mocks.runtime.error).not.toHaveBeenCalled();
    expect(mocks.runtime.exit).not.toHaveBeenCalled();
  });

  it.each([
    ["aurotrone-calendar", "work", undefined, " --profile work", "aurotrone-calendar@latest"],
    ["@aurotrone/diffs", undefined, undefined, "", "@aurotrone/diffs"],
    ["@composio/composio", "work", "staging", " --container staging", "@composio/composio"],
  ] satisfies [string, string | undefined, string | undefined, string, string][])(
    "searches AuroHub plugin families for %s",
    async (packageName, profile, container, context, spec) => {
      mocks.searchInstallablePluginPackages.mockResolvedValueOnce([
        result(packageName, { family: "code-plugin", summary: "Calendar sync" }, 12),
        result("aurotrone-calendar-bundle", { channel: "official", isOfficial: true }, 10),
      ]);

      await withEnvAsync(
        {
          AUROTRONE_PROFILE: profile,
          AUROTRONE_CONTAINER_HINT: container,
        },
        () => runPluginsSearchCommand(["calendar"], { limit: 5 }, mocks.runtime),
      );

      const output = mocks.logs.join("\n");
      expect(output).toContain("aurotrone-calendar-bundle");
      expect(output).toContain(packageName);
      expect(output).toContain(`Install: aurotrone${context} plugins install ${spec}`);
    },
  );

  it("formats catalog version labels while preserving raw JSON values", async () => {
    const results = ["1.2.3", undefined].map((latestVersion, index) =>
      result(`plugin-${index}`, { latestVersion }),
    );
    mocks.searchInstallablePluginPackages.mockResolvedValue(results);

    const program = new Command();
    registerPluginsCli(program);
    await program.parseAsync(["plugins", "search", "version"], { from: "user" });
    const output = mocks.logs.join("\n");
    expect(output).toContain("plugin-0  bundle-plugin | community | v1.2.3\n");
    expect(output).toContain("plugin-1  bundle-plugin | community\n");
    await program.parseAsync(["plugins", "search", "version", "--json"], { from: "user" });
    expect(mocks.runtime.writeJson).toHaveBeenCalledExactlyOnceWith({ results }, 2);
  });

  it.each([
    [[], "Usage: aurotrone plugins search <query>"],
    ["calendar", "offline fixture"],
  ] satisfies [string | string[], string][])(
    "leaves JSON failure for %j to the root renderer",
    async (query, message) => {
      mocks.searchInstallablePluginPackages.mockRejectedValueOnce(new Error("offline fixture"));
      await expect(runPluginsSearchCommand(query, { json: true }, mocks.runtime)).rejects.toThrow(
        message,
      );
      expect(mocks.runtime.error).not.toHaveBeenCalled();
      expect(mocks.runtime.exit).not.toHaveBeenCalled();
    },
  );

  it("rejects partial numeric search limits", async () => {
    const program = new Command();
    program.exitOverride();
    registerPluginsCli(program);

    await expect(
      program.parseAsync(["plugins", "search", "calendar", "--limit", "10ms"], { from: "user" }),
    ).rejects.toThrow("--limit must be a positive integer.");
    expect(mocks.searchInstallablePluginPackages).not.toHaveBeenCalled();
  });
});
