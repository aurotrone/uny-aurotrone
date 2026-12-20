import type { PluginManifestRegistry } from "../plugins/manifest-registry.types.js";
import type { ConfigValidationIssue, AurotroneConfig } from "./types.aurotrone.js";

export type ValidateConfigWithPluginsResult =
  | {
      ok: true;
      config: AurotroneConfig;
      warnings: ConfigValidationIssue[];
      strictIssues?: ConfigValidationIssue[];
    }
  | { ok: false; issues: ConfigValidationIssue[]; warnings: ConfigValidationIssue[] };

export type PreparedConfigValidationPluginMetadata = {
  manifestRegistry: PluginManifestRegistry;
  installedPluginRecordIds: ReadonlySet<string>;
};
