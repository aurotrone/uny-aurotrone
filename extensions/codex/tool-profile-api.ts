import type { AurotroneConfig } from "aurotrone/plugin-sdk/core";
import { resolvePluginConfigObject } from "aurotrone/plugin-sdk/plugin-config-runtime";
import { readCodexPluginConfig } from "./src/app-server/config-parsing.js";
import {
  codexDynamicToolExclusions,
  normalizeCodexDynamicToolName,
} from "./src/app-server/dynamic-tool-profile.js";

export function filterDynamicToolNames(names: readonly string[], config: AurotroneConfig): string[] {
  const excludes = codexDynamicToolExclusions(
    readCodexPluginConfig(resolvePluginConfigObject(config, "codex")),
  );
  return names.filter((name) => !excludes.has(normalizeCodexDynamicToolName(name)));
}
