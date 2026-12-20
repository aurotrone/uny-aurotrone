import {
  createPluginInstallRecordMap,
  setPluginInstallRecordMapEntry,
} from "../config/plugin-install-record-map.js";
import type { AurotroneConfig } from "../config/types.aurotrone.js";
import type { PluginInstallRecord } from "../config/types.plugins.js";
import { resolveSourceCheckoutBundledPluginIds } from "./bundled-sources.js";
import { normalizePluginsConfig, resolveEffectiveEnableState } from "./config-state.js";
import { loadInstalledPluginIndex } from "./installed-plugin-index.js";
import { createInstalledPluginOwnershipResolver } from "./installed-plugin-package-ownership.js";
import {
  resolveTrustedSourceLinkedOfficialAuroHubInstall,
  resolveTrustedSourceLinkedOfficialNpmInstall,
} from "./official-external-install-records.js";
import {
  runPluginPayloadSmokeCheck,
  type PluginPayloadSmokeResult,
} from "./payload-verification.js";

export async function runActivePluginPayloadSmokeCheck(params: {
  cfg: AurotroneConfig;
  records: Record<string, PluginInstallRecord>;
  env: NodeJS.ProcessEnv;
}): Promise<PluginPayloadSmokeResult> {
  return await runPluginPayloadSmokeCheck({
    records: filterRecordsToActive(params),
    env: params.env,
  });
}

export function filterRecordsToActive(params: {
  cfg: AurotroneConfig;
  records: Record<string, PluginInstallRecord>;
  env?: NodeJS.ProcessEnv;
}): Record<string, PluginInstallRecord> {
  const env = params.env ?? process.env;
  const normalizedPluginConfig = normalizePluginsConfig(params.cfg.plugins);
  const ownership = params.cfg.plugins?.load?.paths?.length
    ? createInstalledPluginOwnershipResolver(
        loadInstalledPluginIndex({ config: params.cfg, installRecords: params.records, env }),
        env,
      )
    : undefined;
  const sourceBundledIds = resolveSourceCheckoutBundledPluginIds({
    config: params.cfg,
    installRecords: params.records,
    env,
  });
  const filtered = createPluginInstallRecordMap<PluginInstallRecord>();
  for (const [pluginId, record] of Object.entries(params.records)) {
    if (!record || typeof record !== "object") {
      continue;
    }
    const update = ownership?.resolveUpdate(pluginId);
    if (
      sourceBundledIds.has(pluginId) ||
      (update?.ok && update.value.kind === "operator-managed")
    ) {
      continue;
    }
    const enableState = resolveEffectiveEnableState({
      id: pluginId,
      origin: "global",
      config: normalizedPluginConfig,
      rootConfig: params.cfg,
    });
    if (enableState.enabled) {
      setPluginInstallRecordMapEntry(filtered, pluginId, record);
      continue;
    }
    const officialNpm = resolveTrustedSourceLinkedOfficialNpmInstall({ pluginId, record })?.npmSpec;
    const officialAuroHub = resolveTrustedSourceLinkedOfficialAuroHubInstall({
      pluginId,
      record,
    })?.aurohubSpec;
    if (officialNpm || officialAuroHub) {
      setPluginInstallRecordMapEntry(filtered, pluginId, record);
    }
  }
  return filtered;
}
