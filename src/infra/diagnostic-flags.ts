import { normalizeLowercaseStringOrEmpty } from "@aurotrone/normalization-core/string-coerce";
import { normalizeUniqueStringEntriesLower } from "@aurotrone/normalization-core/string-normalization";
import type { AurotroneConfig } from "../config/types.aurotrone.js";
import { parseDiagnosticEnvFlags } from "./diagnostic-flags-env.js";

const DIAGNOSTICS_ENV = "AUROTRONE_DIAGNOSTICS";

export function isDiagnosticFlagEnabled(
  flag: string,
  cfg?: AurotroneConfig,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  const configFlags = cfg?.diagnostics?.flags ?? [];
  const envFlags = parseDiagnosticEnvFlags(env[DIAGNOSTICS_ENV]);
  const enabledFlags = envFlags.disablesAll
    ? []
    : normalizeUniqueStringEntriesLower([...configFlags, ...envFlags.flags]);
  const target = normalizeLowercaseStringOrEmpty(flag);
  if (!target) {
    return false;
  }
  for (const enabled of enabledFlags) {
    if (enabled === "*" || enabled === "all" || enabled === target) {
      return true;
    }
    if (enabled.endsWith(".*") && target === enabled.slice(0, -2)) {
      return true;
    }
    if (enabled.endsWith("*") && target.startsWith(enabled.slice(0, -1))) {
      return true;
    }
  }
  return false;
}
