import type { AurotroneConfig } from "aurotrone/plugin-sdk/config-contracts";
import { asObjectRecord } from "aurotrone/plugin-sdk/runtime-doctor-migrations";

const REVIEW_JOB_PATH = "plugins.entries.knowledge.config.maintenance.reviewJobId";

export const legacyConfigRules = [
  {
    path: ["plugins", "entries", "knowledge", "config", "maintenance"],
    message: `${REVIEW_JOB_PATH} is retired: maintenance no longer queues the review, which runs on its own schedule. Run "aurotrone doctor --fix" to remove it.`,
    match: (value: unknown) => asObjectRecord(value)?.reviewJobId !== undefined,
  },
];

export function normalizeCompatibilityConfig({ cfg }: { cfg: AurotroneConfig }): {
  config: AurotroneConfig;
  changes: string[];
} {
  const entry = cfg.plugins?.entries?.knowledge;
  const pluginConfig = asObjectRecord(entry?.config);
  const maintenance = asObjectRecord(pluginConfig?.maintenance);
  if (!entry || !pluginConfig || maintenance?.reviewJobId === undefined) {
    return { config: cfg, changes: [] };
  }
  const kept = { ...maintenance };
  delete kept.reviewJobId;
  return {
    config: {
      ...cfg,
      plugins: {
        ...cfg.plugins,
        entries: {
          ...cfg.plugins?.entries,
          knowledge: { ...entry, config: { ...pluginConfig, maintenance: kept } },
        },
      },
    },
    changes: [`Removed ${REVIEW_JOB_PATH}; the review scribe runs on its own schedule.`],
  };
}
