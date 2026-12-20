import { isRecord } from "@aurotrone/normalization-core/record-coerce";
import { listAgentIds } from "../agents/agent-roster.js";
import { resolveAgentConfig } from "../agents/agent-scope-config.js";
import { resolveAgentModelPrimaryValue } from "./model-input.js";
import type { AurotroneConfig } from "./types.aurotrone.js";
import { compareAurotroneVersions } from "./version.js";

const LAST_IMPLICIT_PRIMARY_RELEASE = "2026.11.6";

export function isImplicitPrimaryEraConfig(
  cfg: AurotroneConfig | undefined,
  unstampedVersion?: string | null,
): boolean {
  const touched = cfg?.meta?.lastTouchedVersion ?? unstampedVersion;
  return (
    touched === undefined ||
    (touched !== null &&
      (compareAurotroneVersions(touched, LAST_IMPLICIT_PRIMARY_RELEASE) ?? 1) <= 0)
  );
}

function hasAgentWithoutPrimary(cfg: AurotroneConfig): boolean {
  if (resolveAgentModelPrimaryValue(cfg.agents?.defaults?.model)) {
    return false;
  }
  return listAgentIds(cfg).some(
    (agentId) => !resolveAgentModelPrimaryValue(resolveAgentConfig(cfg, agentId)?.model),
  );
}

export function resolveConfigWriteTouchedVersion(
  cfg: AurotroneConfig,
  previousRaw: unknown,
  version: string,
): string | undefined {
  if (!isRecord(previousRaw) || !hasAgentWithoutPrimary(cfg)) {
    return version;
  }
  const meta = isRecord(previousRaw.meta) ? previousRaw.meta : undefined;
  const previous =
    typeof meta?.lastTouchedVersion === "string" ? meta.lastTouchedVersion : undefined;
  if (cfg.meta?.lastTouchedVersion === version && previous !== version) {
    return version;
  }
  const newerRelease = (compareAurotroneVersions(version, LAST_IMPLICIT_PRIMARY_RELEASE) ?? 1) > 0;
  if (!newerRelease || !isImplicitPrimaryEraConfig({ meta: { lastTouchedVersion: previous } })) {
    return version;
  }
  return previous;
}
