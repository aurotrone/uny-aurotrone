import { asOptionalRecord } from "@aurotrone/normalization-core/record-coerce";
import {
  collectConfiguredAgentHarnessRuntimes,
  type ConfiguredAgentHarnessRuntimeOptions,
} from "../../../agents/harness-runtimes.js";
import type { AurotroneConfig } from "../../../config/types.aurotrone.js";

export function acpxRuntimeIsConfigured(cfg: AurotroneConfig): boolean {
  const acp = asOptionalRecord(cfg.acp);
  const backend = typeof acp?.backend === "string" ? acp.backend.trim().toLowerCase() : "";
  return backend
    ? backend === "acpx"
    : acp?.enabled === true || asOptionalRecord(acp?.dispatch)?.enabled === true;
}

export function collectConfiguredRuntimeIds(
  cfg: AurotroneConfig,
  options?: ConfiguredAgentHarnessRuntimeOptions,
): string[] {
  const ids = new Set(collectConfiguredAgentHarnessRuntimes(cfg, options));
  if (acpxRuntimeIsConfigured(cfg)) {
    ids.add("acpx");
  }
  return [...ids].toSorted((left, right) => left.localeCompare(right));
}
