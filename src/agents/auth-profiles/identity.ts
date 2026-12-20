import { normalizeProviderId } from "@aurotrone/model-catalog-core/provider-id";
import { normalizeOptionalString } from "@aurotrone/normalization-core/string-coerce";
import type { AurotroneConfig } from "../../config/types.aurotrone.js";
import type { AuthProfileStore } from "./types.js";

export function buildAuthProfileId(params: {
  providerId: string;
  profileName?: string | null;
  profilePrefix?: string;
}): string {
  const profilePrefix = normalizeOptionalString(params.profilePrefix) ?? params.providerId;
  const profileName = normalizeOptionalString(params.profileName) ?? "default";
  return `${profilePrefix}:${profileName}`;
}

export function resolveDefaultTokenProfileId(provider: string): string {
  return `${normalizeProviderId(provider)}:manual`;
}

export function resolveAuthProfileMetadata(params: {
  cfg?: AurotroneConfig;
  store?: AuthProfileStore;
  profileId: string;
}): { displayName?: string; email?: string } {
  const configured = params.cfg?.auth?.profiles?.[params.profileId];
  const stored = params.store?.profiles[params.profileId];
  return {
    displayName:
      normalizeOptionalString(configured?.displayName) ??
      normalizeOptionalString(stored?.displayName),
    email: normalizeOptionalString(configured?.email) ?? normalizeOptionalString(stored?.email),
  };
}
