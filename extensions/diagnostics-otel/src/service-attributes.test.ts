import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { withEnv, withTempDir } from "aurotrone/plugin-sdk/test-env";
import { expect, it } from "vitest";
import { redactOtelAttributes } from "./service-attributes.js";
import { normalizeOtelContentValue } from "./service-content-normalization.js";

it("retains built-in credential masking in attributes and captured content with custom patterns", async () => {
  await withTempDir("otel-redaction-", async (dir) => {
    const configPath = join(dir, "aurotrone.json");
    await writeFile(configPath, JSON.stringify({ logging: { redactPatterns: ["sk-.*"] } }));
    withEnv({ AUROTRONE_CONFIG_PATH: configPath }, () => {
      const text = "aurotrone --token=fake-otel-token";
      const expected = "aurotrone --token=***";
      expect(redactOtelAttributes({ "aurotrone.error": text })).toEqual({
        "aurotrone.error": expected,
      });
      expect(normalizeOtelContentValue({ command: text })).toBe(
        JSON.stringify({ command: expected }),
      );
    });
  });
});
