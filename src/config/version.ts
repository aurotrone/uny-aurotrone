import { parse as parseSemver, type SemVer } from "semver";
import {
  compareAurotroneSemver,
  isAurotroneCorrectionSemver,
  normalizeLegacyDotBetaVersion,
} from "../infra/semver.js";

function parseAurotroneVersion(raw: string | null | undefined): SemVer | null {
  if (!raw) {
    return null;
  }
  const normalized = normalizeLegacyDotBetaVersion(raw.trim());
  return parseSemver(normalized);
}

export function normalizeAurotroneVersionBase(raw: string | null | undefined): string | null {
  const parsed = parseAurotroneVersion(raw);
  if (!parsed) {
    return null;
  }
  return `${parsed.major}.${parsed.minor}.${parsed.patch}`;
}

export function compareAurotroneVersions(
  a: string | null | undefined,
  b: string | null | undefined,
): number | null {
  const parsedA = parseAurotroneVersion(a);
  const parsedB = parseAurotroneVersion(b);
  if (!parsedA || !parsedB) {
    return null;
  }
  return compareAurotroneSemver(parsedA, parsedB);
}

export function shouldWarnOnTouchedVersion(
  current: string | null | undefined,
  touched: string | null | undefined,
): boolean {
  const parsedCurrent = parseAurotroneVersion(current);
  const parsedTouched = parseAurotroneVersion(touched);
  if (parsedCurrent && parsedTouched && parsedCurrent.compareMain(parsedTouched) === 0) {
    if (parsedTouched.prerelease.length === 0 || isAurotroneCorrectionSemver(parsedTouched)) {
      return false;
    }
  }
  return parsedCurrent !== null && parsedTouched !== null
    ? compareAurotroneSemver(parsedCurrent, parsedTouched) < 0
    : false;
}
