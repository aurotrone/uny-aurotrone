import type { AurotroneConfig } from "aurotrone/plugin-sdk/config-contracts";

type LegacyConfigRule = {
  path: string[];
  message: string;
  match: (value: unknown) => boolean;
};

export const legacyConfigRules: LegacyConfigRule[] = [];

export function normalizeCompatibilityConfig({ cfg }: { cfg: AurotroneConfig }): {
  config: AurotroneConfig;
  changes: string[];
} {
  return { config: cfg, changes: [] };
}
