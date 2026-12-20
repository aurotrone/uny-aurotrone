import { asRecord } from "@aurotrone/normalization-core/record-coerce";
import type { AurotroneConfig } from "../../../src/config/config.js";

export function unwrapRemoteConfigSnapshot(raw: unknown): AurotroneConfig {
  const rawObj = asRecord(raw);
  const resolved = asRecord(rawObj.resolved);
  if (Object.keys(resolved).length > 0) {
    return resolved as AurotroneConfig;
  }

  const wrapped = asRecord(rawObj.config);
  if (Object.keys(wrapped).length > 0) {
    return wrapped as AurotroneConfig;
  }

  const legacyPayload = asRecord(rawObj.payload);
  const legacyResolved = asRecord(legacyPayload.resolved);
  if (Object.keys(legacyResolved).length > 0) {
    return legacyResolved as AurotroneConfig;
  }

  const legacyConfig = asRecord(legacyPayload.config);
  if (Object.keys(legacyConfig).length > 0) {
    return legacyConfig as AurotroneConfig;
  }

  if (Object.keys(rawObj).length > 0 && !Object.hasOwn(rawObj, "payload")) {
    return rawObj as AurotroneConfig;
  }

  throw new Error("remote gateway config.get returned empty config payload");
}
