import { readStringValue } from "@aurotrone/normalization-core/string-coerce";
import { normalizeCsvOrLooseStringList } from "@aurotrone/normalization-core/string-normalization";
import {
  applyAurotroneManifestInstallCommonFields,
  parseAurotroneManifestInstallBase,
  resolveAurotroneManifestBlock,
  resolveAurotroneManifestInstall,
  resolveAurotroneManifestOs,
  resolveAurotroneManifestRequires,
} from "../shared/frontmatter.js";
import type {
  AurotroneHookMetadata,
  HookEntry,
  HookInstallSpec,
  ParsedHookFrontmatter,
} from "./types.js";

export { parseFrontmatterBlock as parseHookFrontmatter } from "../../packages/markdown-core/src/frontmatter.js";

function parseInstallSpec(input: unknown): HookInstallSpec | undefined {
  const parsed = parseAurotroneManifestInstallBase(input, ["bundled", "npm", "git"]);
  if (!parsed) {
    return undefined;
  }
  const { raw } = parsed;
  const spec = applyAurotroneManifestInstallCommonFields<HookInstallSpec>(
    {
      kind: parsed.kind as HookInstallSpec["kind"],
    },
    parsed,
  );
  if (typeof raw.package === "string") {
    spec.package = raw.package;
  }
  if (typeof raw.repository === "string") {
    spec.repository = raw.repository;
  }

  return spec;
}

export function resolveHookManifestMetadata(
  frontmatter: ParsedHookFrontmatter,
): AurotroneHookMetadata | undefined {
  const metadataObj = resolveAurotroneManifestBlock({ frontmatter });
  if (!metadataObj) {
    return undefined;
  }
  const requires = resolveAurotroneManifestRequires(metadataObj);
  const install = resolveAurotroneManifestInstall(metadataObj, parseInstallSpec);
  const osRaw = resolveAurotroneManifestOs(metadataObj);
  return {
    always: typeof metadataObj.always === "boolean" ? metadataObj.always : undefined,
    emoji: readStringValue(metadataObj.emoji),
    homepage: readStringValue(metadataObj.homepage),
    hookKey: readStringValue(metadataObj.hookKey),
    export: readStringValue(metadataObj.export),
    os: osRaw.length > 0 ? osRaw : undefined,
    events: normalizeCsvOrLooseStringList(metadataObj.events),
    requires,
    install: install.length > 0 ? install : undefined,
  };
}

export function resolveHookKey(hookName: string, entry?: Pick<HookEntry, "metadata">): string {
  return entry?.metadata?.hookKey ?? hookName;
}
