import type { ConfigSnapshotReadMeasure } from "../config/io.js";
import type { AurotroneConfig } from "../config/types.aurotrone.js";
import type { MigrationMessages } from "../infra/state-migrations.types.js";

export async function migrateRetainedStore(params: {
  config: AurotroneConfig;
  env: NodeJS.ProcessEnv;
  measure: ConfigSnapshotReadMeasure;
  report: (result: MigrationMessages) => void;
}): Promise<void> {
  const cfg = retainStoreConfig(params.config);
  if (!cfg) {
    return;
  }
  const { repairLegacyCronStoreWithoutPrompt } = await params.measure(
    "cron-repair-import",
    () => import("./doctor/cron/legacy-repair.js"),
  );
  params.report(
    await params.measure("cron-repair", () =>
      repairLegacyCronStoreWithoutPrompt({ cfg, migrateCodexModelRefs: false }),
    ),
  );
  const { migrateLegacyConfigMachineState } =
    await import("../infra/state-migrations.config-machine-state.js");
  params.report(migrateLegacyConfigMachineState({ config: params.config, env: params.env }));
}

export function withLegacyConfig(
  config: AurotroneConfig,
  legacyConfig: AurotroneConfig | undefined,
): AurotroneConfig {
  const legacyCron = legacyConfig?.cron as Record<string, unknown> | undefined;
  if (
    !legacyCron ||
    (!Object.hasOwn(legacyCron, "store") && !Object.hasOwn(legacyCron, "webhook"))
  ) {
    return config;
  }
  return {
    ...config,
    cron: {
      ...config.cron,
      ...(Object.hasOwn(legacyCron, "store") ? { store: legacyCron.store } : {}),
      ...(Object.hasOwn(legacyCron, "webhook") ? { webhook: legacyCron.webhook } : {}),
    },
  } as AurotroneConfig;
}

function retainStoreConfig(config: AurotroneConfig | undefined): AurotroneConfig | undefined {
  const cron = config?.cron as { store?: unknown; webhook?: unknown } | undefined;
  if (typeof cron?.store !== "string" || !cron.store.trim()) {
    return undefined;
  }
  return {
    cron: {
      store: cron.store,
      ...(Object.hasOwn(cron, "webhook") ? { webhook: cron.webhook } : {}),
    },
  } as AurotroneConfig;
}
