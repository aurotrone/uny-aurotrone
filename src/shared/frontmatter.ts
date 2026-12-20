import { asOptionalObjectRecord } from "@aurotrone/normalization-core/record-coerce";
import {
  normalizeOptionalLowercaseString,
  readStringValue,
} from "@aurotrone/normalization-core/string-coerce";
import { normalizeCsvOrLooseStringList } from "@aurotrone/normalization-core/string-normalization";
import JSON5 from "json5";
import { MANIFEST_KEY } from "../compat/legacy-names.js";
import { parseBooleanValue } from "../utils/boolean.js";
import { parseJsonWithJson5Fallback } from "../utils/parse-json-compat.js";
import type { Requirements } from "./requirements.js";

export function getFrontmatterString(
  frontmatter: Record<string, unknown>,
  key: string,
): string | undefined {
  return readStringValue(frontmatter[key]);
}

export function parseFrontmatterBool(value: string | undefined, fallback: boolean): boolean {
  const parsed = parseBooleanValue(value);
  return parsed === undefined ? fallback : parsed;
}

export function resolveAurotroneManifestBlock(params: {
  frontmatter: Record<string, unknown>;
}): Record<string, unknown> | undefined {
  const raw = getFrontmatterString(params.frontmatter, "metadata");
  if (!raw) {
    return undefined;
  }

  try {
    const parsed = asOptionalObjectRecord(parseJsonWithJson5Fallback(raw, JSON5));
    if (!parsed) {
      return undefined;
    }

    return asOptionalObjectRecord(parsed[MANIFEST_KEY]);
  } catch {
    return undefined;
  }
}

export function resolveAurotroneManifestRequires(
  metadataObj: Record<string, unknown>,
): Omit<Requirements, "os"> | undefined {
  const requiresRaw = asOptionalObjectRecord(metadataObj.requires);
  if (!requiresRaw) {
    return undefined;
  }
  return {
    bins: normalizeCsvOrLooseStringList(requiresRaw.bins),
    anyBins: normalizeCsvOrLooseStringList(requiresRaw.anyBins),
    env: normalizeCsvOrLooseStringList(requiresRaw.env),
    config: normalizeCsvOrLooseStringList(requiresRaw.config),
  };
}

export function resolveAurotroneManifestInstall<T>(
  metadataObj: Record<string, unknown>,
  parseInstallSpec: (input: unknown) => T | undefined,
): T[] {
  const installRaw = Array.isArray(metadataObj.install) ? (metadataObj.install as unknown[]) : [];
  return installRaw
    .map((entry) => parseInstallSpec(entry))
    .filter((entry): entry is T => Boolean(entry));
}

export function resolveAurotroneManifestOs(metadataObj: Record<string, unknown>): string[] {
  return normalizeCsvOrLooseStringList(metadataObj.os);
}

type ParsedAurotroneManifestInstallBase = {
  raw: Record<string, unknown>;
  kind: string;
  id?: string;
  label?: string;
  bins?: string[];
};

export function parseAurotroneManifestInstallBase(
  input: unknown,
  allowedKinds: readonly string[],
): ParsedAurotroneManifestInstallBase | undefined {
  const raw = asOptionalObjectRecord(input);
  if (!raw) {
    return undefined;
  }
  const kindRaw =
    typeof raw.kind === "string" ? raw.kind : typeof raw.type === "string" ? raw.type : "";
  const kind = normalizeOptionalLowercaseString(kindRaw) ?? "";
  if (!allowedKinds.includes(kind)) {
    return undefined;
  }

  const common = {
    ...(typeof raw.id === "string" ? { id: raw.id } : {}),
    ...(typeof raw.label === "string" ? { label: raw.label } : {}),
  };
  const bins = normalizeCsvOrLooseStringList(raw.bins);
  return { raw, kind, ...common, ...(bins.length > 0 ? { bins } : {}) };
}

export function applyAurotroneManifestInstallCommonFields<
  T extends { id?: string; label?: string; bins?: string[] },
>(spec: T, parsed: Pick<ParsedAurotroneManifestInstallBase, "id" | "label" | "bins">): T {
  if (parsed.id) {
    spec.id = parsed.id;
  }
  if (parsed.label) {
    spec.label = parsed.label;
  }
  if (parsed.bins) {
    spec.bins = parsed.bins;
  }
  return spec;
}
