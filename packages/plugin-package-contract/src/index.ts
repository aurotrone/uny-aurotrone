import { isRecord } from "../../normalization-core/src/record-coerce.js";
import { normalizeOptionalString } from "../../normalization-core/src/string-coerce.js";

export type JsonObject = Record<string, unknown>;

export type ExternalPluginCompatibility = {
  pluginApiRange?: string;
  builtWithAurotroneVersion?: string;
  pluginSdkVersion?: string;
  minGatewayVersion?: string;
};

export type ExternalPluginValidationIssue = {
  fieldPath: string;
  message: string;
};

export type ExternalCodePluginValidationResult = {
  compatibility?: ExternalPluginCompatibility;
  issues: ExternalPluginValidationIssue[];
};

export const EXTERNAL_CODE_PLUGIN_REQUIRED_FIELD_PATHS = [
  "aurotrone.compat.pluginApi",
  "aurotrone.build.aurotroneVersion",
] as const;

export {
  MAX_PLUGIN_RECOMMENDED_PROMPTS,
  MAX_PLUGIN_RECOMMENDED_PROMPT_LENGTH,
  validatePluginRecommendedPrompts,
} from "./recommended-prompts.js";
export { PLUGIN_CATEGORY_SLUGS, validatePluginCategories } from "./categories.js";
export type { PluginCategorySlug, PluginCategoriesValidationResult } from "./categories.js";

function readAurotroneBlock(packageJson: unknown) {
  const root = isRecord(packageJson) ? packageJson : undefined;
  const aurotrone = isRecord(root?.aurotrone) ? root.aurotrone : undefined;
  const compat = isRecord(aurotrone?.compat) ? aurotrone.compat : undefined;
  const build = isRecord(aurotrone?.build) ? aurotrone.build : undefined;
  const install = isRecord(aurotrone?.install) ? aurotrone.install : undefined;
  return { root, aurotrone, compat, build, install };
}

export function normalizeExternalPluginCompatibility(
  packageJson: unknown,
): ExternalPluginCompatibility | undefined {
  const { root, compat, build, install } = readAurotroneBlock(packageJson);
  const version = normalizeOptionalString(root?.version);
  const minHostVersion = normalizeOptionalString(install?.minHostVersion);
  const compatibility: ExternalPluginCompatibility = {};

  const fields = [
    ["pluginApiRange", normalizeOptionalString(compat?.pluginApi)],
    ["minGatewayVersion", normalizeOptionalString(compat?.minGatewayVersion) ?? minHostVersion],
    ["builtWithAurotroneVersion", normalizeOptionalString(build?.aurotroneVersion) ?? version],
    ["pluginSdkVersion", normalizeOptionalString(build?.pluginSdkVersion)],
  ] as const;
  for (const [key, value] of fields) {
    if (value) {
      compatibility[key] = value;
    }
  }

  return Object.keys(compatibility).length > 0 ? compatibility : undefined;
}

export function listMissingExternalCodePluginFieldPaths(packageJson: unknown): string[] {
  const { compat, build } = readAurotroneBlock(packageJson);
  const missing: string[] = [];
  if (!normalizeOptionalString(compat?.pluginApi)) {
    missing.push("aurotrone.compat.pluginApi");
  }
  if (!normalizeOptionalString(build?.aurotroneVersion)) {
    missing.push("aurotrone.build.aurotroneVersion");
  }
  return missing;
}

export function validateExternalCodePluginPackageJson(
  packageJson: unknown,
): ExternalCodePluginValidationResult {
  const issues = listMissingExternalCodePluginFieldPaths(packageJson).map((fieldPath) => ({
    fieldPath,
    message: `${fieldPath} is required for external code plugin packages.`,
  }));
  return {
    compatibility: normalizeExternalPluginCompatibility(packageJson),
    issues,
  };
}
