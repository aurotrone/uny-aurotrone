import { coerceConfig } from "../../../config/io.read-helpers.js";
import type { ConfigFileSnapshot } from "../../../config/types.js";
import type { AurotroneConfig } from "../../../config/types.aurotrone.js";
import { readPluginDoctorContracts } from "../../../plugins/doctor-contract-registry.js";
import { migrateLegacyConfig } from "./legacy-config-migrate.js";

type StateMigrationConfigInput = {
  cfg?: AurotroneConfig;
  pluginDoctorConfig?: AurotroneConfig;
  sourceConfigBeforeMigrations?: AurotroneConfig;
};

export async function resolveStateMigrationConfigInput(params: {
  snapshot: ConfigFileSnapshot;
  baseConfig: AurotroneConfig;
  postConvergenceConfig?: AurotroneConfig;
}): Promise<StateMigrationConfigInput | null> {
  const pluginDoctorConfig = (params.snapshot.sourceConfig ??
    params.snapshot.config ??
    params.snapshot.parsed) as AurotroneConfig | undefined;
  const sourceConfigBeforeMigrations =
    params.snapshot.sourceConfigBeforeMigrations ?? pluginDoctorConfig;
  const context = {
    sourceConfigBeforeMigrations,
    ...(pluginDoctorConfig ? { pluginDoctorConfig } : {}),
  };
  if (params.postConvergenceConfig) {
    return { cfg: params.postConvergenceConfig, ...context };
  }
  if (params.snapshot.valid) {
    return params.snapshot.legacyIssues.length > 0 && pluginDoctorConfig !== undefined
      ? { cfg: params.baseConfig, pluginDoctorConfig, sourceConfigBeforeMigrations }
      : { cfg: params.baseConfig, sourceConfigBeforeMigrations };
  }
  const migrationSource = pluginDoctorConfig ?? params.snapshot.parsed;
  if (params.snapshot.legacyIssues.length === 0 || migrationSource === undefined) {
    return null;
  }
  const migrated = migrateLegacyConfig(migrationSource, {
    sourceConfigBeforeMigrations: params.snapshot.sourceConfigBeforeMigrations,
    pluginCompatibility: await readPluginDoctorContracts({
      config: coerceConfig(migrationSource),
      surface: "configRepair",
    }),
  });
  if (!migrated.config || migrated.partiallyValid) {
    return {
      pluginDoctorConfig: (pluginDoctorConfig ?? migrationSource) as AurotroneConfig,
    };
  }
  return { cfg: migrated.config, ...context };
}
