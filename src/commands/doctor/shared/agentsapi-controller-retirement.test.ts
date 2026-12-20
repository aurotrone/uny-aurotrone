import path from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import type { AurotroneConfig } from "../../../config/types.aurotrone.js";
import { validateConfigObjectWithPlugins } from "../../../config/validation.js";
import { createPluginCache, withPluginCache } from "../../../plugins/plugin-cache.js";
import { maybeRepairInvalidPluginConfig } from "./invalid-plugin-config.js";
import { findDoctorLegacyConfigIssues } from "./legacy-config-issues.js";

afterEach(() => vi.unstubAllEnvs());

it.each([true, false])(
  "preserves retired AgentsAPI ownership through Doctor repair when enabled=%s",
  async (enabled) => {
    vi.stubEnv("AUROTRONE_BUNDLED_PLUGINS_DIR", path.resolve("extensions"));
    vi.stubEnv("AUROTRONE_TEST_TRUST_BUNDLED_PLUGINS_DIR", "1");
    vi.stubEnv("AUROTRONE_DISABLE_BUNDLED_PLUGINS", undefined);
    const config: AurotroneConfig = {
      plugins: {
        allow: ["agentsapi"],
        entries: {
          agentsapi: {
            enabled,
            config: { environment: "self_hosted", executorController: "original-controller" },
          },
        },
      },
    };
    const before = structuredClone(config);
    await withPluginCache(createPluginCache(), async () => {
      expect(await findDoctorLegacyConfigIssues(config)).toContainEqual(
        expect.objectContaining({
          path: "plugins.entries.agentsapi.config.executorController",
          message: expect.stringContaining("previous Aurotrone version"),
        }),
      );
      if (enabled) {
        expect(validateConfigObjectWithPlugins(config).ok).toBe(false);
      }
      expect(await maybeRepairInvalidPluginConfig(config)).toEqual({ config: before, changes: [] });
    });
    expect(config).toEqual(before);
  },
);
