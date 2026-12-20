import fs from "node:fs/promises";
import path from "node:path";
import { writeFixtureJson } from "../../../cli/cli-fixtures.test-support.js";
import type { AurotroneConfig } from "../../../config/types.aurotrone.js";
import type { PluginInstallRecord } from "../../../config/types.plugins.js";
import { seedInstalledPluginIndex } from "../../../plugins/test-helpers/installed-plugin-index.js";
import type { AurotroneTestState } from "../../../test-utils/aurotrone-test-state.js";

export async function seedRecoveryOwner(
  state: AurotroneTestState,
  config: AurotroneConfig,
  options: { version?: string; minHostVersion?: string; root?: string } = {},
) {
  const root = options.root ?? state.statePath("extensions", "aurotrone-qqbot");
  const version = options.version ?? "2.0.3";
  await fs.mkdir(root, { recursive: true });
  await fs.writeFile(path.join(root, "index.js"), "module.exports = {};\n");
  await writeFixtureJson(path.join(root, "aurotrone.plugin.json"), {
    id: "aurotrone-qqbot",
    legacyPluginIds: ["qqbot"],
    configSchema: { type: "object" },
  });
  await writeFixtureJson(path.join(root, "package.json"), {
    name: "@tencent-connect/aurotrone-qqbot",
    version,
    aurotrone: {
      extensions: ["./index.js"],
      ...(options.minHostVersion ? { install: { minHostVersion: options.minHostVersion } } : {}),
    },
  });
  const records: Record<string, PluginInstallRecord> = {
    "aurotrone-qqbot": {
      source: "npm",
      spec: `@tencent-connect/aurotrone-qqbot@${version}`,
      resolvedName: "@tencent-connect/aurotrone-qqbot",
      resolvedSpec: `@tencent-connect/aurotrone-qqbot@${version}`,
      version,
      installPath: root,
    },
  };
  await seedInstalledPluginIndex(records, { config, env: state.env });
  return { root, records };
}
